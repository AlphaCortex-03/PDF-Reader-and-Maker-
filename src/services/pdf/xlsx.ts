/** Excel .xlsx workbooks: values, number formats, bold and column order. Charts and colours are not read. */
import type JSZip from 'jszip';
import { formatCell } from './cellFormat';

const MAX_ROWS = 3000;
const COLS_PER_TABLE = 10;

const tags = (root: Document | Element, name: string) => Array.from(root.getElementsByTagNameNS('*', name));
const col = (ref: string) => {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? '') n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};
/** Text of a shared or inline string, without the pronunciation hints Japanese files carry. */
const richText = (el: Element) => tags(el, 't').filter((t) => t.parentElement?.localName !== 'rPh').map((t) => t.textContent ?? '').join('');

interface Cell { text: string; bold: boolean; right: boolean }

export async function xlsxToHtml(zip: JSZip): Promise<{ root: HTMLElement; wide: boolean }> {
  const xml = async (path: string) => {
    const f = zip.file(path);
    return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null;
  };
  const book = await xml('xl/workbook.xml');
  if (!book) throw new Error('This Excel file is damaged');
  const rels = new Map(tags((await xml('xl/_rels/workbook.xml.rels')) ?? book, 'Relationship')
    .map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']));
  const date1904 = /^(1|true)$/.test(tags(book, 'workbookPr')[0]?.getAttribute('date1904') ?? '');
  const strings = await xml('xl/sharedStrings.xml');
  const shared = strings ? tags(strings, 'si').map(richText) : [];

  const css = await xml('xl/styles.xml');
  const custom = new Map(css ? tags(css, 'numFmt').map((f) => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '']) : []);
  const fontList = css && tags(css, 'fonts')[0];
  const bolds = fontList ? tags(fontList, 'font').map((f) => tags(f, 'b').some((b) => !/^(0|false)$/.test(b.getAttribute('val') ?? ''))) : [];
  const xfs = css && tags(css, 'cellXfs')[0];
  const styles = xfs ? tags(xfs, 'xf').map((x) => ({
    format: Number(x.getAttribute('numFmtId') ?? 0), bold: bolds[Number(x.getAttribute('fontId') ?? 0)] ?? false,
  })) : [];

  const read = (c: Element): Cell => {
    const type = c.getAttribute('t') ?? 'n';
    const style = styles[Number(c.getAttribute('s') ?? 0)];
    const bold = style?.bold ?? false;
    const raw = tags(c, 'v')[0]?.textContent ?? '';
    if (type === 's') return { text: shared[Number(raw)] ?? '', bold, right: false };
    if (type === 'inlineStr') return { text: richText(c), bold, right: false };
    if (type === 'b') return { text: raw === '1' ? 'TRUE' : 'FALSE', bold, right: false };
    if (type !== 'n' || raw === '') return { text: raw, bold, right: false };
    return { text: formatCell(Number(raw), style?.format ?? 0, custom.get(style?.format ?? 0), date1904), bold, right: true };
  };

  const root = new DOMParser().parseFromString('', 'text/html').body;
  const add = (parent: Element, tag: string, text = '') => {
    const el = root.ownerDocument.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  let wide = false;
  const sheets = tags(book, 'sheet').filter((s) => !/hidden/i.test(s.getAttribute('state') ?? ''));
  for (const s of sheets) {
    const id = Array.from(s.attributes).find((a) => a.localName === 'id' && a.name.includes(':'))?.value ?? '';
    const target = rels.get(id) ?? '';
    const sheet = await xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!sheet) continue;
    const hidden = new Set<number>();
    for (const c of tags(sheet, 'col'))
      if (/^(1|true)$/.test(c.getAttribute('hidden') ?? ''))
        for (let i = Number(c.getAttribute('min')); i <= Math.min(16384, Number(c.getAttribute('max'))); i++) hidden.add(i - 1);

    const rows: Array<Map<number, Cell>> = [];
    let more = 0;
    for (const r of tags(sheet, 'row')) {
      if (/^(1|true)$/.test(r.getAttribute('hidden') ?? '')) continue;
      const cells = new Map<number, Cell>();
      let at = -1;
      for (const c of tags(r, 'c')) {
        const ref = c.getAttribute('r');
        at = ref ? col(ref) : at + 1;
        const cell = read(c);
        if (cell.text.trim() && !hidden.has(at)) cells.set(at, cell);
      }
      if (!cells.size) continue;
      if (rows.length < MAX_ROWS) rows.push(cells); else more++;
    }
    if (!rows.length) continue;
    // Only columns that hold something, so an empty spacer column costs no width.
    const used = [...new Set(rows.flatMap((r) => [...r.keys()]))].sort((a, b) => a - b);
    if (used.length > 6) wide = true;
    const title = add(root, 'h2', s.getAttribute('name') ?? 'Sheet');
    if (root.children.length > 1) title.setAttribute('data-page', '');
    for (let from = 0; from < used.length; from += COLS_PER_TABLE) {
      const part = used.slice(from, from + COLS_PER_TABLE);
      if (used.length > COLS_PER_TABLE) add(root, 'p', `Columns ${from + 1} to ${from + part.length} of ${used.length}`);
      const table = add(root, 'table');
      for (const r of rows) {
        if (used.length > COLS_PER_TABLE && !part.some((c) => r.has(c))) continue;
        const tr = add(table, 'tr');
        for (const c of part) {
          const cell = r.get(c);
          const td = add(tr, cell?.bold ? 'th' : 'td', cell?.text ?? '');
          if (cell?.right) td.setAttribute('data-right', '');
        }
      }
    }
    if (more) add(root, 'p', `${more} more rows are not shown. This app converts the first ${MAX_ROWS} rows of a sheet.`);
  }
  if (!root.children.length) throw new Error('This Excel file is empty');
  return { root, wide };
}
