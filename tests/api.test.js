import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createAi } from '../server/ai.js';
import { createStore } from '../server/store.js';
import { createDescriptionServer } from '../server/app.js';
import { startMockAi } from './helpers/mock-ai.js';

process.emitWarning = () => {};
const CSV = readFileSync(new URL('../public/exemplo-produtos.csv', import.meta.url), 'utf8');
const KEY = 'chave-de-acesso-descricoes';
const OK = (nome) => ({ titulo: nome, meta: `Meta de ${nome}`, descricao: 'Texto.', beneficios: ['a', 'b', 'c'], tags: ['x'] });
let mock, server, base;
let plan = ({ body }) => ({ text: JSON.stringify(OK(body.messages[0].content.match(/Nome: (.*)/)[1])) });
const call = (method, path, body, { key = KEY, text } = {}) =>
  fetch(base + path, { method, headers: { 'X-Api-Key': key, 'Content-Type': text ? 'text/csv' : 'application/json' }, body: text ?? (body ? JSON.stringify(body) : undefined) });
const ndjson = async (res) => (await res.text()).trim().split('\n').map((l) => JSON.parse(l));

beforeAll(async () => {
  mock = await startMockAi((c) => plan(c));
  const ai = createAi(mock.config('anthropic', { prices: { input: 1, output: 5 } }), { retries: 0 });
  server = createDescriptionServer({ ai, store: createStore(':memory:'), apiKey: KEY, rateLimit: { limit: 10_000, windowMs: 60_000 } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await mock.close();
});

describe('API', () => {
  it('exige chave e valida o produto', async () => {
    expect((await call('GET', '/api/config', null, { key: '' })).status).toBe(401);
    const r = await call('POST', '/api/gerar', { nome: 'X' });
    expect([r.status, Object.keys((await r.json()).error.details)]).toEqual([422, ['caracteristicas']]);
  });

  it('gera, edita (avisos recalculados) e gera de novo com outro tom', async () => {
    const item = await (await call('POST', '/api/gerar', { nome: 'Caneca 300 ml', caracteristicas: 'Cerâmica\n300 ml', tom: 'descontraido' })).json();
    expect(item).toMatchObject({ result: { titulo: 'Caneca 300 ml' }, warnings: [], options: { tom: 'descontraido' } });
    expect(item.cost).toBeGreaterThan(0);
    const edited = await (await call('PATCH', `/api/itens/${item.id}`, { descricao: 'Agora com garantia de 2 anos.', beneficios: 'um\ndois\ntrês' })).json();
    expect(edited).toMatchObject({ edited: true, result: { beneficios: ['um', 'dois', 'três'] } });
    expect(edited.warnings[0].message).toMatch(/: 2\./);
    expect((await call('PATCH', `/api/itens/${item.id}`, { titulo: '  ' })).status).toBe(422);
    const again = await (await call('POST', `/api/itens/${item.id}/regenerar`, { tom: 'tecnico' })).json();
    expect(again).toMatchObject({ id: item.id, edited: false, options: { tom: 'tecnico' }, warnings: [] });
  });

  it('lote: valida o CSV antes, gera em paralelo, guarda erros por linha e exporta', async () => {
    let n = 0;
    plan = ({ body }) => {
      const nome = body.messages[0].content.match(/Nome: (.*)/)[1];
      n += 1;
      return nome.startsWith('Organizador') ? { status: 400, error: 'conteúdo recusado' } : { text: JSON.stringify(OK(nome)), delayMs: 5 };
    };
    const bad = await call('POST', '/api/lotes', null, { text: 'a;b\n1;2' });
    expect(bad.status).toBe(422);
    const msgs = await ndjson(await call('POST', '/api/lotes?nome=Teste&tom=sofisticado', null, { text: CSV }));
    expect(msgs[0]).toMatchObject({ type: 'start', total: 5, skipped: [{ row: 7 }] });
    const items = msgs.filter((m) => m.type === 'item').map((m) => m.item);
    expect(items.map((i) => i.row).sort()).toEqual([2, 3, 4, 5, 6]);
    expect(items.find((i) => i.row === 5).error).toMatch(/recusou o pedido: conteúdo recusado/);
    expect(msgs.at(-1)).toMatchObject({ type: 'end', ok: 4, failed: 1, status: 'concluido' });
    expect(n).toBe(5);
    const id = msgs[0].batchId;
    const bytes = new Uint8Array(await (await call('GET', `/api/lotes/${id}/exportar.csv`)).arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM: o Excel abre com acentos certos
    const csv = new TextDecoder().decode(bytes);
    expect(csv.split('\r\n')[0]).toBe('linha;nome;categoria;titulo_seo;meta_descricao;descricao;beneficios;tags;avisos;erro');
    expect(csv.split('\r\n')[1]).toMatch(/^2;Garrafa térmica 500 ml;Casa e cozinha;Garrafa térmica 500 ml;/);
    const json = await (await call('GET', `/api/lotes/${id}/exportar.json`)).json();
    expect(json.map((j) => j.linha)).toEqual([2, 3, 4, 5, 6]);
    expect((await (await call('GET', '/api/lotes')).json())[0]).toMatchObject({ name: 'Teste', ok: 4, failed: 1, status: 'concluido', options: { tom: 'sofisticado' } });
  });

  it('lote para na hora se a chave for recusada', async () => {
    plan = () => ({ status: 401 });
    const msgs = await ndjson(await call('POST', '/api/lotes', null, { text: CSV }));
    expect(msgs.at(-1)).toMatchObject({ type: 'end', status: 'interrompido', ok: 0 });
    expect(msgs.filter((m) => m.type === 'item').length).toBeLessThanOrEqual(2);
  });
});
