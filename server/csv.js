/** Escrita de CSV para o Excel em português (separador ";" e BOM). Origem: contacts-api (#30). */

/** Célula segura: aspas quando precisa e fórmulas (=, +, -, @) neutralizadas com apóstrofo. */
export function csvCell(value) {
  let v = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;

/**
 * Leitura de CSV (RFC 4180): aspas, aspas dobradas, quebra de linha dentro de aspas, BOM.
 * Descobre o separador (";" ou ",") pela primeira linha.
 */
export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const first = src.slice(0, src.search(/\r?\n|$/));
  const sep = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return { rows: rows.filter((r) => r.some((c) => c.trim() !== '')), separator: sep };
}
