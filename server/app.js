/**
 * API do gerador de descrições. A chave da IA fica só no servidor. Com API_KEY, toda
 * rota exige o cabeçalho X-Api-Key (chave de acesso a este app).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, SECURITY_HEADERS, createHttpServer, createRouter, readJson, readText, sendJson, sendText } from './http.js';
import { AiError, cost, publicConfig } from './ai.js';
import { LENGTHS, LIMITS, TONES, generate, validateOptions, validateProduct } from './generator.js';
import { parseCsv, toCsv } from './csv.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();
export const MAX_ROWS = 200;
const norm = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
const COLUMNS = {
  nome: ['nome', 'produto', 'nome_do_produto', 'titulo', 'name'],
  categoria: ['categoria', 'category'],
  caracteristicas: ['caracteristicas', 'detalhes', 'especificacoes', 'descricao', 'features'],
  publico: ['publico', 'publico_alvo', 'audience'],
  palavrasChave: ['palavras_chave', 'palavraschave', 'keywords', 'seo'],
};

/** Lê o CSV do lote: acha as colunas pelo nome (sem ligar para acento e maiúscula) e valida cada linha. */
export function readBatchCsv(text) {
  const { rows } = parseCsv(text);
  if (rows.length < 2) throw new HttpError(422, 'validation_failed', 'O CSV precisa de cabeçalho e pelo menos uma linha.', { arquivo: 'CSV vazio.' });
  const head = rows[0].map(norm);
  const index = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  if (index.nome < 0 || index.caracteristicas < 0) {
    throw new HttpError(422, 'validation_failed', 'Faltam colunas no CSV.', { arquivo: 'O CSV precisa das colunas "nome" e "caracteristicas" (opcionais: categoria, publico, palavras_chave).' });
  }
  const data = rows.slice(1);
  if (data.length > MAX_ROWS) throw new HttpError(422, 'validation_failed', 'CSV grande demais.', { arquivo: `No máximo ${MAX_ROWS} produtos por lote (este tem ${data.length}).` });
  const valid = [];
  const skipped = [];
  data.forEach((r, i) => {
    const input = Object.fromEntries(Object.entries(index).map(([k, j]) => [k, j >= 0 ? (r[j] ?? '') : '']));
    const { product, errors } = validateProduct(input);
    if (Object.keys(errors).length) skipped.push({ row: i + 2, name: product.nome || '(sem nome)', reason: Object.values(errors).join(' ') });
    else valid.push({ row: i + 2, product });
  });
  return { valid, skipped, columns: Object.keys(index).filter((k) => index[k] >= 0) };
}

export function createDescriptionServer({ ai, store, apiKey = '', concurrency = 2, staticDir = null, corsOrigins = [], rateLimit = { limit: 300, windowMs: 60_000 } }) {
  const expected = apiKey ? digest(apiKey) : null;
  const guard = (handler) => async (ctx) => {
    if (expected) {
      const given = ctx.req.headers['x-api-key'];
      if (!given) throw new HttpError(401, 'missing_key', 'Informe a chave de acesso (cabeçalho X-Api-Key).');
      if (!timingSafeEqual(digest(given), expected)) throw new HttpError(401, 'invalid_key', 'Chave de acesso inválida.');
    }
    try {
      return await handler(ctx);
    } catch (err) {
      throw err instanceof AiError ? new HttpError(err.status, err.code, err.message) : err;
    }
  };
  const json = (status, fn) => guard(async (ctx) => sendJson(ctx.res, status, await fn(ctx)));
  const needAi = () => {
    if (!ai.config.configured) throw new HttpError(503, 'not_configured', 'A IA não está configurada. Defina IA_PROVEDOR, IA_MODELO e a chave no arquivo .env (veja o README).');
  };
  /** Cancela a chamada à IA se o navegador desistir. */
  const abortOnClose = (req, res) => {
    const ctrl = new AbortController();
    res.on('close', () => !res.writableFinished && ctrl.abort());
    return ctrl.signal;
  };
  const run = async (product, options, signal) => {
    const r = await generate(ai, product, options, { signal });
    return { ...r, model: ai.config.model, cost: cost(r.usage, ai.config.prices) };
  };

  async function single({ req, res }) {
    const body = await readJson(req, { limit: 64 * 1024 });
    const { product, errors } = validateProduct(body);
    if (Object.keys(errors).length) throw new HttpError(422, 'validation_failed', 'Confira os campos destacados.', errors);
    const options = validateOptions(body);
    needAi();
    const r = await run(product, options, abortOnClose(req, res));
    return store.save({ product, options, ...r });
  }

  async function regenerate({ req, res, params }) {
    const item = store.get(params.id);
    const body = await readJson(req, { limit: 4 * 1024 });
    const options = validateOptions({ ...item.options, ...body });
    needAi();
    const r = await run(item.product, options, abortOnClose(req, res));
    return store.replace(item.id, { ...r, options });
  }

  /** Lote: valida o CSV inteiro antes, depois gera em paralelo (2 por vez) e vai mandando cada resultado. */
  async function batch({ req, res, query }) {
    const options = validateOptions({ tom: query.get('tom') ?? undefined, tamanho: query.get('tamanho') ?? undefined });
    const { valid, skipped, columns } = readBatchCsv(await readText(req, { limit: 2 * 1024 * 1024 }));
    if (!valid.length) throw new HttpError(422, 'validation_failed', 'Nenhuma linha válida no CSV.', { arquivo: skipped.slice(0, 3).map((s) => `Linha ${s.row}: ${s.reason}`).join(' ') });
    needAi();
    const name = String(query.get('nome') ?? '').trim().slice(0, 80) || `Lote de ${new Date().toLocaleDateString('pt-BR')}`;
    const batchId = store.createBatch(name, options, valid.length);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', ...res.extraHeaders });
    const send = (o) => !res.writableEnded && res.write(`${JSON.stringify(o)}\n`);
    const signal = abortOnClose(req, res);
    send({ type: 'start', batchId, total: valid.length, skipped, columns });
    let next = 0;
    let ok = 0;
    let failed = 0;
    let stopFatal = null;
    const worker = async () => {
      while (next < valid.length && !signal.aborted && !stopFatal) {
        const { row, product } = valid[next++];
        try {
          const r = await run(product, options, signal);
          ok += 1;
          send({ type: 'item', item: store.save({ batchId, row, product, options, ...r }) });
        } catch (err) {
          if (signal.aborted) break;
          failed += 1;
          send({ type: 'item', item: store.save({ batchId, row, product, options, error: err.message, usage: err.usage }) });
          // chave errada ou provedor sem configuração: não adianta continuar
          if (['auth', 'not_configured', 'model'].includes(err.code)) stopFatal = err;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, valid.length) }, worker));
    const status = signal.aborted ? 'cancelado' : stopFatal ? 'interrompido' : 'concluido';
    store.finishBatch(batchId, status);
    send({ type: 'end', ok, failed, status, message: stopFatal ? `Parado: ${stopFatal.message}` : null });
    res.end();
  }

  const exportRows = (items) => [
    ['linha', 'nome', 'categoria', 'titulo_seo', 'meta_descricao', 'descricao', 'beneficios', 'tags', 'avisos', 'erro'],
    ...items.map((i) => [i.row ?? '', i.product.nome, i.product.categoria, i.result?.titulo ?? '', i.result?.meta ?? '', i.result?.descricao ?? '', i.result?.beneficios.join(' | ') ?? '', i.result?.tags.join(', ') ?? '', i.warnings.map((w) => w.message).join(' '), i.error ?? '']),
  ];

  const router = createRouter()
    .get('/api/config', json(200, () => ({ ai: publicConfig(ai.config), tones: Object.keys(TONES), lengths: Object.keys(LENGTHS), limits: { ...LIMITS, rows: MAX_ROWS }, keyRequired: Boolean(expected) })))
    .post('/api/gerar', json(201, single))
    .get('/api/itens', json(200, ({ query }) => store.list({ batchId: query.get('lote') })))
    .get('/api/itens/:id', json(200, ({ params }) => store.get(params.id)))
    .patch('/api/itens/:id', json(200, async ({ req, params }) => store.edit(params.id, await readJson(req, { limit: 64 * 1024 }))))
    .delete('/api/itens/:id', json(200, ({ params }) => store.remove(params.id)))
    .post('/api/itens/:id/regenerar', json(200, regenerate))
    .post('/api/lotes', guard(batch))
    .get('/api/lotes', json(200, () => store.batches()))
    .get('/api/lotes/:id', json(200, ({ params }) => ({ ...store.batch(params.id), items: store.list({ batchId: params.id }) })))
    .delete('/api/lotes/:id', json(200, ({ params }) => store.removeBatch(params.id)))
    .get(
      '/api/lotes/:id/exportar.csv',
      guard(({ res, params }) => sendText(res, 200, toCsv(exportRows(store.list({ batchId: store.batch(params.id).id }))), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="descricoes-lote-${Number(params.id)}.csv"` })),
    )
    .get(
      '/api/lotes/:id/exportar.json',
      guard(({ res, params }) => {
        const items = store.list({ batchId: store.batch(params.id).id }).map((i) => ({ linha: i.row, nome: i.product.nome, ...(i.result ?? {}), avisos: i.warnings.map((w) => w.message), erro: i.error }));
        return sendText(res, 200, `${JSON.stringify(items, null, 2)}\n`, 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="descricoes-lote-${Number(params.id)}.json"` });
      }),
    );

  return createHttpServer({ router, staticDir, corsOrigins, rateLimit });
}
