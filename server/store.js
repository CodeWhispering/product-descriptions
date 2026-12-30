/**
 * Produtos gerados (avulsos ou em lote), com o texto editável depois e os avisos de
 * conferência recalculados a cada edição.
 */
import { openDatabase } from './db.js';
import { HttpError } from './http.js';
import { check, validateProduct } from './generator.js';

const MIGRATIONS = [
  `CREATE TABLE batches (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     options TEXT NOT NULL,
     total INTEGER NOT NULL,
     status TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE TABLE items (
     id INTEGER PRIMARY KEY,
     batch_id INTEGER REFERENCES batches(id) ON DELETE CASCADE,
     row_number INTEGER,
     product TEXT NOT NULL,
     options TEXT NOT NULL,
     result TEXT,
     warnings TEXT NOT NULL DEFAULT '[]',
     error TEXT,
     edited INTEGER NOT NULL DEFAULT 0,
     model TEXT,
     input_tokens INTEGER,
     output_tokens INTEGER,
     cost REAL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX items_batch ON items(batch_id, row_number);`,
];

export function createStore(file, { now = () => new Date() } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const stamp = () => now().toISOString();
  const view = (r) => ({
    id: r.id,
    batchId: r.batch_id,
    row: r.row_number,
    product: JSON.parse(r.product),
    options: JSON.parse(r.options),
    result: r.result ? JSON.parse(r.result) : null,
    warnings: JSON.parse(r.warnings),
    error: r.error,
    edited: Boolean(r.edited),
    model: r.model,
    usage: r.input_tokens == null ? null : { input: r.input_tokens, output: r.output_tokens },
    cost: r.cost,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });
  const row = (id) => {
    const r = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(id));
    if (!r) throw new HttpError(404, 'not_found', 'Produto não encontrado.');
    return r;
  };

  function save({ batchId = null, row: rowNumber = null, product, options, result = null, warnings = [], error = null, model = null, usage = null, cost = null }) {
    const t = stamp();
    return view(
      db
        .prepare('INSERT INTO items (batch_id, row_number, product, options, result, warnings, error, model, input_tokens, output_tokens, cost, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *')
        .get(batchId, rowNumber, JSON.stringify(product), JSON.stringify(options), result && JSON.stringify(result), JSON.stringify(warnings), error, model, usage?.input ?? null, usage?.output ?? null, cost, t, t),
    );
  }

  /** Troca o resultado (nova geração) mantendo o mesmo item. */
  function replace(id, { result, warnings, error = null, model, usage, cost, options }) {
    const r = row(id);
    db.prepare('UPDATE items SET result = ?, warnings = ?, error = ?, edited = 0, model = ?, input_tokens = ?, output_tokens = ?, cost = ?, options = ?, updated_at = ? WHERE id = ?').run(
      result ? JSON.stringify(result) : r.result,
      JSON.stringify(warnings ?? []),
      error,
      model ?? r.model,
      usage?.input ?? null,
      usage?.output ?? null,
      cost ?? null,
      JSON.stringify(options ?? JSON.parse(r.options)),
      stamp(),
      r.id,
    );
    return view(row(id));
  }

  /** Edição manual do texto gerado: valida e recalcula os avisos. */
  function edit(id, input) {
    const r = row(id);
    if (!r.result) throw new HttpError(409, 'no_result', 'Este produto ainda não tem texto gerado.');
    const cur = JSON.parse(r.result);
    const next = { ...cur };
    const d = {};
    for (const k of ['titulo', 'meta', 'descricao']) {
      if (input[k] === undefined) continue;
      next[k] = String(input[k]).replace(/\r\n?/g, '\n').trim();
      if (!next[k]) d[k] = 'Não pode ficar vazio.';
      else if (next[k].length > 5000) d[k] = 'Texto longo demais.';
    }
    for (const k of ['beneficios', 'tags']) {
      if (input[k] === undefined) continue;
      const list = (Array.isArray(input[k]) ? input[k] : String(input[k]).split('\n')).map((x) => String(x).trim()).filter(Boolean);
      next[k] = k === 'tags' ? list.map((x) => x.toLowerCase()) : list;
      if (!list.length) d[k] = 'Coloque pelo menos um item.';
    }
    if (Object.keys(d).length) throw new HttpError(422, 'validation_failed', 'Confira os campos destacados.', d);
    const { product } = validateProduct(JSON.parse(r.product));
    db.prepare('UPDATE items SET result = ?, warnings = ?, edited = 1, updated_at = ? WHERE id = ?').run(JSON.stringify(next), JSON.stringify(check(next, product)), stamp(), r.id);
    return view(row(id));
  }

  const get = (id) => view(row(id));
  const list = ({ batchId } = {}) =>
    (batchId ? db.prepare('SELECT * FROM items WHERE batch_id = ? ORDER BY row_number').all(Number(batchId)) : db.prepare('SELECT * FROM items WHERE batch_id IS NULL ORDER BY id DESC LIMIT 100').all()).map(view);
  const remove = (id) => (row(id), db.prepare('DELETE FROM items WHERE id = ?').run(Number(id)), { ok: true });

  // ---------------------------------------------------------------- lotes
  const createBatch = (name, options, total) => db.prepare("INSERT INTO batches (name, options, total, status, created_at) VALUES (?, ?, ?, 'gerando', ?) RETURNING id").get(name, JSON.stringify(options), total, stamp()).id;
  const finishBatch = (id, status) => db.prepare('UPDATE batches SET status = ? WHERE id = ?').run(status, id);
  const batchView = (b) => {
    const c = db.prepare('SELECT COUNT(result) AS ok, COUNT(error) AS failed, SUM(cost) AS cost FROM items WHERE batch_id = ?').get(b.id);
    return { id: b.id, name: b.name, options: JSON.parse(b.options), total: b.total, status: b.status, ok: c.ok, failed: c.failed, cost: c.cost, createdAt: b.created_at };
  };
  const batch = (id) => {
    const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(Number(id));
    if (!b) throw new HttpError(404, 'not_found', 'Lote não encontrado.');
    return batchView(b);
  };
  const batches = () => db.prepare('SELECT * FROM batches ORDER BY id DESC LIMIT 50').all().map(batchView);
  const removeBatch = (id) => (batch(id), db.prepare('DELETE FROM batches WHERE id = ?').run(Number(id)), { ok: true });

  return { save, replace, edit, get, list, remove, createBatch, finishBatch, batch, batches, removeBatch, close: () => db.close() };
}
