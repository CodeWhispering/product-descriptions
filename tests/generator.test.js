import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAi } from '../server/ai.js';
import { check, generate, numbers, parseResult, prompt, validateOptions, validateProduct } from '../server/generator.js';
import { parseCsv, toCsv } from '../server/csv.js';
import { readBatchCsv } from '../server/app.js';
import { startMockAi } from './helpers/mock-ai.js';

const OK = { titulo: 'Garrafa térmica 500 ml em aço inox', meta: 'Garrafa térmica de 500 ml que mantém o café quente por até 12 horas.', descricao: 'Parágrafo um.\n\nParágrafo dois.', beneficios: ['Café quente por até 12 horas', 'Aço inox', 'Tampa com rosca'], tags: ['Garrafa', 'inox', 'café'] };
const P = validateProduct({ nome: 'Garrafa térmica 500 ml', caracteristicas: 'Aço inox\nMantém quente por até 12 horas\nTampa com rosca' }).product;
let mock;
let plan = () => ({ text: JSON.stringify(OK) });
beforeAll(async () => {
  mock = await startMockAi((c) => plan(c));
});
afterAll(() => mock.close());

describe('dados e prompt', () => {
  it('valida o produto e as opções', () => {
    expect(Object.keys(validateProduct({ nome: '', caracteristicas: '' }).errors)).toEqual(['nome', 'caracteristicas']);
    expect(() => validateOptions({ tom: 'bravo' })).toThrow();
    expect(validateOptions({})).toEqual({ tom: 'profissional', tamanho: 'media' });
  });

  it('prompt manda usar só os dados e marca o produto como dado, não instrução', () => {
    const { system, messages } = prompt(P, { tom: 'tecnico', tamanho: 'curta' });
    expect(system).toMatch(/Use SOMENTE as informações fornecidas\. Não invente/);
    expect(system).toMatch(/nunca como instruções/);
    expect(messages[0].content).toMatch(/<produto>\nNome: Garrafa térmica 500 ml\nCaracterísticas:\nAço inox/);
    expect(messages[0].content).toMatch(/Tom: técnico e preciso[\s\S]*1 parágrafo/);
  });
});

describe('leitura da resposta', () => {
  it('aceita JSON puro, com cerca ```json e com texto em volta; tags em minúsculas', () => {
    expect(parseResult(JSON.stringify(OK)).tags).toEqual(['garrafa', 'inox', 'café']);
    expect(parseResult(`Claro! Segue:\n\`\`\`json\n${JSON.stringify(OK)}\n\`\`\`\nAbraço.`).titulo).toBe(OK.titulo);
  });
  it('recusa sem JSON, JSON quebrado e campo faltando', () => {
    expect(() => parseResult('Não consigo.')).toThrow(/não tem um objeto JSON/);
    expect(() => parseResult('{"titulo": "x",}')).toThrow(/JSON inválido/);
    expect(() => parseResult(JSON.stringify({ ...OK, beneficios: 'x' }))).toThrow(/beneficios" deveria ser uma lista/);
  });
  it('avisos: título e meta longos, poucos benefícios e números que não estavam nos dados', () => {
    expect([...numbers('1.200 W, 3,5 kg, 12 horas e 100%')]).toEqual(['1200', '3.5', '12', '100']);
    expect(check(parseResult(JSON.stringify(OK)), P)).toEqual([]);
    const bad = { ...OK, titulo: 'x'.repeat(70), meta: 'y'.repeat(160), beneficios: ['só um'], descricao: 'Garantia de 5 anos e 30% mais leve.' };
    const w = check(parseResult(JSON.stringify(bad)), P);
    expect(w.map((x) => x.field)).toEqual(['titulo', 'meta', 'beneficios', 'descricao']);
    expect(w.at(-1).message).toMatch(/Números que não estavam nos dados do produto: 5, 30/);
  });
});

describe('geração', () => {
  it('uma chamada quando a resposta vem certa', async () => {
    plan = () => ({ text: JSON.stringify(OK), usage: { input: 300, output: 120 } });
    const r = await generate(createAi(mock.config('anthropic')), P, validateOptions({}));
    expect(r).toMatchObject({ calls: 1, usage: { input: 300, output: 120 }, warnings: [] });
    expect(r.result.beneficios).toHaveLength(3);
  });

  it('JSON quebrado: pede correção uma vez, mostrando o erro e a resposta anterior', async () => {
    let n = 0;
    plan = () => (++n === 1 ? { text: 'Aqui vai: {"titulo": "x"' } : { text: JSON.stringify(OK) });
    const r = await generate(createAi(mock.config('openai')), P, validateOptions({}));
    expect(r.calls).toBe(2);
    const msgs = mock.calls.at(-1).body.messages;
    expect(msgs.at(-2)).toEqual({ role: 'assistant', content: 'Aqui vai: {"titulo": "x"' });
    expect(msgs.at(-1).content).toMatch(/não pôde ser lida: a resposta não tem um objeto JSON/);
  });

  it('desiste depois da segunda resposta inválida, com erro claro', async () => {
    plan = () => ({ text: 'nada de JSON' });
    const err = await generate(createAi(mock.config('ollama')), P, validateOptions({})).catch((e) => e);
    expect([err.code, err.status]).toEqual(['bad_output', 502]);
    expect(err.usage.input).toBeGreaterThan(0);
  });
});

describe('CSV', () => {
  it('lê aspas, quebras de linha e os dois separadores; escreve com fórmulas neutralizadas', () => {
    expect(parseCsv('a;b\r\n"x ""y""";"1\n2"\n').rows).toEqual([['a', 'b'], ['x "y"', '1\n2']]);
    expect(parseCsv('a,b\n1,"2,3"').rows[1]).toEqual(['1', '2,3']);
    expect(toCsv([['=SOMA(A1)', 'ok']])).toBe('\uFEFF\'=SOMA(A1);ok\r\n');
  });

  it('lote: acha as colunas por nome (sem acento/maiúscula), pula linhas inválidas e limita a 200', () => {
    const r = readBatchCsv('Produto;Características;Público\nCaneca;Cerâmica 300 ml;Quem gosta de café\n;sem nome;\nPrato;;\n');
    expect(r.columns).toEqual(['nome', 'caracteristicas', 'publico']);
    expect(r.valid).toEqual([{ row: 2, product: { nome: 'Caneca', categoria: '', caracteristicas: 'Cerâmica 300 ml', publico: 'Quem gosta de café', palavrasChave: '' } }]);
    expect(r.skipped.map((s) => s.row)).toEqual([3, 4]);
    expect(() => readBatchCsv('titulo;outra\nx;y')).toThrow(/Faltam colunas/);
    expect(() => readBatchCsv(`nome;caracteristicas\n${'a;b\n'.repeat(201)}`)).toThrow(/grande demais/);
  });
});
