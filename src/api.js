/** Chamadas à API e exibição de erros. */
import { $, $$, h, toast } from './dom.js';

const store = {
  get(k) {
    try {
      return localStorage.getItem(k) ?? '';
    } catch {
      return '';
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* sem armazenamento: vale só nesta aba */
    }
  },
};
let key = '';
try {
  key = sessionStorage.getItem('descricoes:chave') ?? '';
} catch {
  /* ok */
}
export function setKey(k) {
  key = k;
  try {
    sessionStorage.setItem('descricoes:chave', k);
  } catch {
    /* ok */
  }
}
/** Quem está usando (aparece no histórico). Fica neste navegador. */
let who = store.get('descricoes:pessoa');
export const getWho = () => who;
export function setWho(name) {
  who = name;
  store.set('descricoes:pessoa', name);
}
export { store };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Erro ${status}`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details ?? null;
  }
}

/** `body` vai como JSON; `text` vai como está (ex.: o conteúdo de um CSV). */
export async function api(path, { method = 'GET', body, text, raw, signal } = {}) {
  const headers = {};
  if (key) headers['X-Api-Key'] = key;
  if (who) headers['X-Pessoa'] = encodeURIComponent(who);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (text !== undefined) headers['Content-Type'] = 'text/csv; charset=utf-8';
  const res = await fetch(`/api${path}`, { method, headers, signal, body: text ?? (body === undefined ? undefined : JSON.stringify(body)) });
  if (res.status === 401 && $('#keybar')) {
    $('#keybar').hidden = false;
    $('#key-msg').textContent = key ? 'Chave recusada.' : 'Este aplicativo exige chave de acesso.';
    $('#key').focus();
  }
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return raw ? res : res.json();
}

/** Erros 422 embaixo de cada campo; o resto vira aviso. */
export function showErrors(form, err) {
  $$('.field__err', form).forEach((n) => n.remove());
  $$('[aria-invalid]', form).forEach((n) => (n.removeAttribute('aria-invalid'), n.removeAttribute('aria-describedby')));
  if (err.status !== 422 || !err.details) return toast(err.message);
  let any = false;
  for (const [name, msg] of Object.entries(err.details)) {
    const input = form.elements[name] ?? form.querySelector(`[name="${CSS.escape(name)}"]`);
    if (!input?.setAttribute) continue;
    any = true;
    input.setAttribute('aria-invalid', 'true');
    // campo dentro de <label>: a mensagem vai no rótulo; senão, logo depois do campo
    const err = h('span', { class: 'field__err', id: `erro-${name}` }, msg);
    const host = input.closest('label');
    if (host) host.append(err);
    else input.after(err);
    input.setAttribute('aria-describedby', err.id);
  }
  if (!any) toast(Object.values(err.details).join(' '));
  form.querySelector('[aria-invalid]')?.focus();
  return undefined;
}

/** Tira as mensagens de erro e as marcações dos campos. */
export function clearErrors(form) {
  $$('.field__err', form).forEach((n) => n.remove());
  $$('[aria-invalid]', form).forEach((n) => (n.removeAttribute('aria-invalid'), n.removeAttribute('aria-describedby')));
}
