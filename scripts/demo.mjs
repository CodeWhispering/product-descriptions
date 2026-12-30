/**
 * Demonstração SEM IA: um servidor local imita a API e monta um "texto de teste" só
 * rearranjando os dados do produto (a tela avisa numa faixa). Serve para ver a
 * interface, o lote e a exportação sem chave.
 *   npm run build && npm run demo
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));
const { startMockAi } = await import('../tests/helpers/mock-ai.js');
const { createAi } = await import('../server/ai.js');
const { createStore } = await import('../server/store.js');
const { createDescriptionServer } = await import('../server/app.js');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--porta');
const port = Number(i >= 0 ? process.argv[i + 1] : 3053);

const mock = await startMockAi(({ body }) => {
  const p = body.messages[0].content.split('<produto>')[1].split('</produto>')[0];
  const field = (k) => (p.match(new RegExp(`^${k}: (.*)$`, 'm')) ?? [])[1] ?? '';
  const features = p.split('Características:\n')[1].split(/\n(?:Público|Palavras-chave)/)[0].split('\n').map((s) => s.trim()).filter(Boolean);
  const nome = field('Nome');
  const tags = field('Palavras-chave para SEO').split(',').map((s) => s.trim()).filter(Boolean);
  const out = {
    titulo: `${nome}${field('Categoria') ? ` | ${field('Categoria')}` : ''}`,
    meta: `Texto de teste (sem IA): ${nome}. ${features[0] ?? ''}.`.slice(0, 150),
    descricao: `Este é um texto de teste, montado sem IA só com os dados informados.\n\n${nome}: ${features.join('; ').toLowerCase()}.`,
    beneficios: features.slice(0, 5),
    tags: tags.length ? tags : [nome.toLowerCase()],
  };
  return { text: JSON.stringify(out, null, 1), chunkSize: 40, delayMs: 40 };
});
const ai = createAi({ ...mock.config('anthropic'), label: 'Servidor de teste', model: 'sem-ia', timeoutMs: 60_000, demo: true });
const store = createStore(':memory:');
const dist = resolve(root, 'dist');
const server = createDescriptionServer({ ai, store, staticDir: existsSync(dist) ? dist : null, rateLimit: { limit: 5000, windowMs: 60_000 } });
server.listen(port, '127.0.0.1', () => {
  console.log(`Demonstração (sem IA) em http://127.0.0.1:${port}`);
  process.send?.({ ready: true, port });
});
const stop = () => server.close(() => mock.close().then(() => process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
