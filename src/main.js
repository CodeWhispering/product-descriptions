import '@fontsource/albert-sans/400.css';
import '@fontsource/albert-sans/600.css';
import '@fontsource/albert-sans/800.css';
import '@fontsource/young-serif/400.css';
import './style.css';
import { $, $$, fill, h, toast } from './dom.js';
import { api, clearErrors, setKey, showErrors } from './api.js';

const S = { config: null, current: null, ctrl: null };
const TONE = { profissional: 'Profissional', descontraido: 'Descontraído', tecnico: 'Técnico', sofisticado: 'Sofisticado' };
const fmtCost = (v) => (v == null ? null : v < 0.01 ? `US$ ${v.toFixed(4)}` : `US$ ${v.toFixed(2)}`);
const n = (v) => v.toLocaleString('pt-BR');

// ------------------------------------------------------------------ carregar
async function boot() {
  try {
    S.config = await api('/config');
    const a = S.config.ai;
    $('#demo').hidden = !a.demo;
    fill($('#ai'), a.configured ? [h('span', { class: 'dot', 'aria-hidden': 'true' }), `${a.label} · `, h('code', {}, a.model)] : h('span', { class: 'warn', title: a.problems.join(' ') }, `IA não configurada: ${a.problems[0]}`));
    await Promise.all([renderRecent(), renderBatches()]);
    document.body.dataset.state = 'pronto';
  } catch (err) {
    if (err.status !== 401) toast(err.message);
  }
}
$('#keybar').addEventListener('submit', (e) => {
  e.preventDefault();
  setKey($('#key').value.trim());
  $('#keybar').hidden = true;
  boot();
});

// abas
for (const tab of $$('.tab')) {
  tab.addEventListener('click', () => {
    for (const t of $$('.tab')) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
    }
  });
}

// ------------------------------------------------------------------ um produto
const form = $('#form');
$('#example').addEventListener('click', () => {
  const f = form.elements;
  f.nome.value = 'Garrafa térmica 500 ml';
  f.categoria.value = 'Casa e cozinha';
  f.caracteristicas.value = 'Aço inox com parede dupla\nMantém bebidas quentes por até 12 horas e geladas por até 24 horas\nTampa com rosca e alça\nLivre de BPA';
  f.publico.value = 'Quem leva café ou água para o trabalho';
  f.palavrasChave.value = 'garrafa térmica, garrafa inox';
});

async function withBusy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  document.body.classList.add('is-busy');
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = old;
    document.body.classList.remove('is-busy');
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!S.config.ai.configured) return toast('Configure a IA no arquivo .env para gerar textos (veja o README).');
  const f = form.elements;
  const body = { nome: f.nome.value, categoria: f.categoria.value, caracteristicas: f.caracteristicas.value, publico: f.publico.value, palavrasChave: f.palavrasChave.value, tom: f.tom.value, tamanho: f.tamanho.value };
  try {
    fill($('#out'), h('div', { class: 'placeholder is-busy' }, h('p', { class: 'big' }, 'Escrevendo…'), h('p', {}, 'Isso leva alguns segundos.')));
    const item = await withBusy($('#go'), 'Gerando…', () => api('/gerar', { method: 'POST', body }));
    clearErrors(form);
    show(item);
    renderRecent();
  } catch (err) {
    showErrors(form, err);
    fill($('#out'), h('div', { class: 'placeholder' }, h('p', { class: 'big' }, 'Não deu certo'), h('p', { class: 'error' }, err.message)));
  }
  return undefined;
});

/** Mostra o resultado: cada parte com contador de caracteres, botão de copiar e edição. */
function show(item) {
  S.current = item;
  const r = item.result;
  const out = $('#out');
  if (!r) {
    fill(out, h('div', { class: 'placeholder' }, h('p', { class: 'big' }, item.product.nome), h('p', { class: 'error' }, item.error ?? 'Sem texto.')));
    return;
  }
  const warnFor = (field) => item.warnings.filter((w) => w.field === field).map((w) => h('p', { class: 'warn-line', role: 'note' }, '⚠ ', w.message));
  const counter = (text, max) => h('span', { class: `count ${max && text.length > max ? 'is-over' : ''}` }, max ? `${text.length}/${max}` : `${text.split(/\s+/).filter(Boolean).length} palavras`);
  const block = (key, label, content, { max, value } = {}) =>
    h(
      'section',
      { class: 'block', dataset: { field: key } },
      h('div', { class: 'block__head' }, h('h3', {}, label), counter(value ?? '', max), h('button', { type: 'button', class: 'link', onclick: () => copy(value, label) }, 'Copiar')),
      content,
      warnFor(key),
    );
  fill(
    out,
    h(
      'header',
      { class: 'out__head' },
      h('div', {}, h('p', { class: 'kicker' }, `${TONE[item.options.tom]} · ${item.options.tamanho}${item.edited ? ' · editado' : ''}`), h('h2', {}, item.product.nome)),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => editMode(item) }, 'Editar'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => regenerate(item) }, 'Gerar de novo'),
        h('button', { type: 'button', class: 'btn btn--sm', onclick: () => copy(asText(item), 'Tudo') }, 'Copiar tudo'),
      ),
    ),
    // prévia de como aparece no buscador
    h('div', { class: 'serp', 'aria-label': 'Prévia no buscador' }, h('p', { class: 'serp__url' }, 'sualoja.com.br › produto'), h('p', { class: 'serp__title' }, r.titulo.length > 60 ? `${r.titulo.slice(0, 59)}…` : r.titulo), h('p', { class: 'serp__meta' }, r.meta.length > 155 ? `${r.meta.slice(0, 154)}…` : r.meta)),
    block('titulo', 'Título SEO', h('p', { class: 'value' }, r.titulo), { max: 60, value: r.titulo }),
    block('meta', 'Meta descrição', h('p', { class: 'value' }, r.meta), { max: 155, value: r.meta }),
    block('descricao', 'Descrição', h('div', { class: 'value prose' }, r.descricao.split(/\n\s*\n/).map((p) => h('p', {}, p))), { value: r.descricao }),
    block('beneficios', 'Benefícios', h('ul', { class: 'value' }, r.beneficios.map((b) => h('li', {}, b))), { value: r.beneficios.map((b) => `- ${b}`).join('\n') }),
    block('tags', 'Etiquetas', h('p', { class: 'tags' }, r.tags.map((t) => h('span', {}, t))), { value: r.tags.join(', ') }),
    h('p', { class: 'muted small' }, [item.model && `Modelo ${item.model}`, item.usage && `${n(item.usage.input)} → ${n(item.usage.output)} tokens`, fmtCost(item.cost)].filter(Boolean).join(' · ')),
  );
  for (const k of ['titulo', 'meta']) {
    const max = k === 'titulo' ? 60 : 155;
    $(`[data-field="${k}"] .count`, out).textContent = `${r[k].length}/${max}`;
  }
}

const asText = (item) => {
  const r = item.result;
  return `${r.titulo}\n\n${r.meta}\n\n${r.descricao}\n\nBenefícios:\n${r.beneficios.map((b) => `- ${b}`).join('\n')}\n\nEtiquetas: ${r.tags.join(', ')}`;
};
async function copy(textValue, label) {
  try {
    await navigator.clipboard.writeText(textValue);
    toast(`${label} copiado.`);
  } catch {
    toast('O navegador não deixou copiar.');
  }
}

function editMode(item) {
  const r = item.result;
  const f = h(
    'form',
    { class: 'form edit', novalidate: true },
    h('h2', {}, `Editar: ${item.product.nome}`),
    h('label', {}, 'Título SEO', h('input', { name: 'titulo', value: r.titulo })),
    h('label', {}, 'Meta descrição', h('textarea', { name: 'meta', rows: '2' }, r.meta)),
    h('label', {}, 'Descrição', h('textarea', { name: 'descricao', rows: '8' }, r.descricao)),
    h('label', {}, 'Benefícios (um por linha)', h('textarea', { name: 'beneficios', rows: '5' }, r.beneficios.join('\n'))),
    h('label', {}, 'Etiquetas (separadas por vírgula)', h('input', { name: 'tags', value: r.tags.join(', ') })),
    h('div', { class: 'row' }, h('button', { class: 'btn' }, 'Salvar'), h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => show(item) }, 'Cancelar')),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const el = f.elements;
    try {
      const saved = await api(`/itens/${item.id}`, { method: 'PATCH', body: { titulo: el.titulo.value, meta: el.meta.value, descricao: el.descricao.value, beneficios: el.beneficios.value, tags: el.tags.value.split(',') } });
      toast('Salvo. Os avisos foram conferidos de novo.');
      show(saved);
      renderRecent();
    } catch (err) {
      showErrors(f, err);
    }
  });
  fill($('#out'), f);
  f.elements.titulo.focus();
}

async function regenerate(item) {
  try {
    const fresh = await withBusy($('#go'), 'Gerando…', () => api(`/itens/${item.id}/regenerar`, { method: 'POST', body: {} }));
    show(fresh);
    toast('Nova versão gerada.');
  } catch (err) {
    toast(err.message);
  }
}

async function renderRecent() {
  const items = await api('/itens');
  fill(
    $('#recent'),
    items.length
      ? items.slice(0, 20).map((i) =>
          h('li', {}, h('button', { type: 'button', class: 'recent__item', onclick: () => show(i) }, h('strong', {}, i.product.nome), h('span', { class: 'muted small' }, `${TONE[i.options.tom]}${i.warnings.length ? ` · ${i.warnings.length} ${i.warnings.length === 1 ? 'aviso' : 'avisos'}` : ''}`))),
        )
      : h('li', { class: 'muted small' }, 'Nada ainda.'),
  );
}

// ------------------------------------------------------------------ lote
const bform = $('#batch-form');
$('#batch-stop').addEventListener('click', () => S.ctrl?.abort());
bform.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!S.config.ai.configured) return toast('Configure a IA no arquivo .env para gerar textos (veja o README).');
  const f = bform.elements;
  const file = f.arquivo.files[0];
  if (!file) return showErrors(bform, { status: 422, details: { arquivo: 'Escolha um arquivo CSV.' } });
  if (file.size > 2 * 1024 * 1024) return showErrors(bform, { status: 422, details: { arquivo: 'Arquivo grande demais (máximo 2 MB).' } });
  let textValue = new TextDecoder('utf-8').decode(await file.arrayBuffer());
  if (textValue.includes('\uFFFD')) textValue = new TextDecoder('windows-1252').decode(await file.arrayBuffer());
  const qs = new URLSearchParams({ nome: f.nome.value, tom: f.tom.value, tamanho: f.tamanho.value });
  const ctrl = new AbortController();
  S.ctrl = ctrl;
  let res;
  try {
    res = await api(`/lotes?${qs}`, { method: 'POST', text: textValue, raw: true, signal: ctrl.signal });
  } catch (err) {
    return showErrors(bform, err);
  }
  clearErrors(bform);
  $('#batch-go').hidden = true;
  $('#batch-stop').hidden = false;
  const out = $('#batch-out');
  const prog = $('#progress');
  prog.hidden = false;
  let total = 0;
  let got = 0;
  let batchId = null;
  const table = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Linha'), h('th', { scope: 'col' }, 'Produto'), h('th', { scope: 'col' }, 'Título SEO'), h('th', { scope: 'col' }, 'Situação'))), h('tbody'));
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg.type === 'start') {
          total = msg.total;
          batchId = msg.batchId;
          fill(
            out,
            msg.skipped.length > 0 && h('div', { class: 'skipped' }, h('strong', {}, `${msg.skipped.length} ${msg.skipped.length === 1 ? 'linha pulada' : 'linhas puladas'}:`), h('ul', {}, msg.skipped.map((s) => h('li', {}, `Linha ${s.row}${s.name === '(sem nome)' ? '' : ` (${s.name})`}: ${s.reason}`)))),
            table,
          );
        } else if (msg.type === 'item') {
          got += 1;
          const i = msg.item;
          // dois são gerados ao mesmo tempo: a linha entra na posição certa
          const tr = h(
              'tr',
              { class: i.error ? 'is-error' : '', dataset: { row: String(i.row) } },
              h('td', {}, String(i.row)),
              h('td', {}, h('button', { type: 'button', class: 'linklike', onclick: () => openItem(i) }, i.product.nome)),
              h('td', {}, i.result?.titulo ?? '—'),
              h('td', {}, i.error ? h('span', { class: 'bad' }, i.error) : i.warnings.length ? h('span', { class: 'warn-tag' }, `${i.warnings.length} ${i.warnings.length === 1 ? 'aviso' : 'avisos'}`) : h('span', { class: 'ok-tag' }, 'ok')),
            );
          const after = $$('tbody tr', table).find((r) => Number(r.dataset.row) > i.row);
          $('tbody', table).insertBefore(tr, after ?? null);
          $('#progress-fill').style.width = `${(got / total) * 100}%`;
          $('#progress-text').textContent = `${got} de ${total} produtos`;
        } else if (msg.type === 'end') {
          $('#progress-text').textContent = `${msg.status === 'concluido' ? 'Pronto' : msg.status === 'cancelado' ? 'Cancelado' : 'Interrompido'}: ${msg.ok} ${msg.ok === 1 ? 'gerado' : 'gerados'}${msg.failed ? `, ${msg.failed} com erro` : ''}.`;
          if (msg.message) toast(msg.message);
          out.prepend(
            h(
              'div',
              { class: 'row exports' },
              h('button', { type: 'button', class: 'btn btn--sm', onclick: () => download(`/lotes/${batchId}/exportar.csv`, `descricoes-lote-${batchId}.csv`) }, 'Baixar CSV'),
              h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => download(`/lotes/${batchId}/exportar.json`, `descricoes-lote-${batchId}.json`) }, 'Baixar JSON'),
            ),
          );
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') toast(err.message);
  }
  if (ctrl.signal.aborted) $('#progress-text').textContent = `Parado em ${got} de ${total}. Os já gerados ficaram salvos.`;
  $('#batch-go').hidden = false;
  $('#batch-stop').hidden = true;
  renderBatches();
  return undefined;
});

function openItem(i) {
  $('#tab-one').click();
  show(i);
  $('#out').scrollIntoView?.({ block: 'start' });
}

async function download(path, name) {
  try {
    const res = await api(path, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    toast(err.message);
  }
}

async function renderBatches() {
  const list = await api('/lotes');
  fill(
    $('#batches'),
    list.length
      ? list.map((b) =>
          h(
            'li',
            {},
            h('span', {}, h('strong', {}, b.name), h('span', { class: 'muted small' }, ` · ${b.ok}/${b.total} · ${b.status}${b.cost != null ? ` · ${fmtCost(b.cost)}` : ''}`)),
            h('button', { type: 'button', class: 'link', onclick: () => download(`/lotes/${b.id}/exportar.csv`, `descricoes-lote-${b.id}.csv`) }, 'CSV'),
          ),
        )
      : h('li', { class: 'muted small' }, 'Nenhum lote ainda.'),
  );
}

boot();
