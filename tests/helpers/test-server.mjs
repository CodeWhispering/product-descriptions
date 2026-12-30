// Servidor para os testes de interface: gerador ligado ao servidor de IA de teste.
process.emitWarning = () => {};
const { startMockAi } = await import('./mock-ai.js');
const { createAi } = await import('../../server/ai.js');
const { createStore } = await import('../../server/store.js');
const { createDescriptionServer } = await import('../../server/app.js');

const mock = await startMockAi(({ body }) => {
  const nome = body.messages[0].content.match(/Nome: (.*)/)[1];
  return { text: JSON.stringify({ titulo: `${nome} com ótimo acabamento e preço justo para você`, meta: `Compre ${nome}.`, descricao: 'Primeiro parágrafo.\n\nSegundo, com garantia de 3 anos.', beneficios: ['Leve', 'Resistente', 'Bonito'], tags: ['Teste'] }) };
});
const ai = createAi(mock.config('anthropic'), { retries: 0 });
const server = createDescriptionServer({ ai, store: createStore(':memory:'), rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => mock.close().then(() => process.exit(0))));
