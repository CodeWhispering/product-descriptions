// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const text = (el) => (typeof el === 'string' ? $(el) : el)?.textContent.replace(/\s+/g, ' ').trim();
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = fn();
      if (v) return v;
    } catch {}
    if (Date.now() > end) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 20));
  }
};
const submit = (f) => f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
let server;
const copied = [];

beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  globalThis.fetch = (u, o) => nodeFetch(server.base + u, o);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => copied.push(t) }, configurable: true });
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/, '');
  await import('../src/main.js');
  await until(() => document.body.dataset.state === 'pronto');
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 200));
  globalThis.fetch = nodeFetch;
  await server?.stop();
});

describe('interface', () => {
  it('erro por campo quando falta característica', async () => {
    $('#form').elements.nome.value = 'Caneca';
    submit($('#form'));
    await until(() => $('#form').elements.caracteristicas.getAttribute('aria-invalid') === 'true');
  });

  it('gera, mostra prévia do buscador, contadores e avisos', async () => {
    $('#example').click();
    submit($('#form'));
    await until(() => $('.serp'));
    expect(text('.serp__title')).toMatch(/…$/);
    expect(text('[data-field="titulo"] .count')).toMatch(/^\d+\/60$/);
    expect($('[data-field="titulo"] .count').classList.contains('is-over')).toBe(true);
    expect(text('[data-field="titulo"] .warn-line')).toMatch(/o Google costuma cortar/);
    expect(text('[data-field="descricao"] .warn-line')).toMatch(/Números que não estavam nos dados do produto: 3/);
    expect($$('[data-field="beneficios"] li').map(text)).toEqual(['Leve', 'Resistente', 'Bonito']);
    await until(() => text('#recent').includes('Garrafa térmica 500 ml'));
  });

  it('copiar tudo junta os campos; editar salva e confere de novo', async () => {
    $$('.out__head .btn').find((b) => text(b) === 'Copiar tudo').click();
    await until(() => copied.length === 1);
    expect(copied[0]).toMatch(/^Garrafa térmica 500 ml com ótimo[\s\S]*Benefícios:\n- Leve\n- Resistente\n- Bonito\n\nEtiquetas: teste$/);
    $$('.out__head .btn').find((b) => text(b) === 'Editar').click();
    const f = await until(() => $('#out form.edit'));
    f.elements.titulo.value = 'Garrafa térmica 500 ml';
    f.elements.descricao.value = 'Sem números inventados.';
    submit(f);
    await until(() => text('.kicker')?.includes('editado'));
    expect($$('.warn-line')).toHaveLength(0);
  });
});
