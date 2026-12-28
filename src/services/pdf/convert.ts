import { isNative } from '../native';

/** Everything the app can open besides PDF. Each is turned into a PDF copy, so every reader tool works on it. */
const OPEN_EXTENSIONS = ['.pdf', '.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.txt', '.md', '.markdown', '.csv', '.log'];
/** Android's file picker greys out types it has no name for, such as .md, so there everything can be picked. */
export const openAccept = isNative ? '*/*' : OPEN_EXTENSIONS.join(',');

export interface Opened { name: string; bytes: Uint8Array; converted: boolean; textOnly: boolean }

const starts = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v);
const EXT = /\.([a-z0-9]{1,8})$/i;

function decodeText(b: Uint8Array): string {
  if (starts(b, 0xff, 0xfe)) return new TextDecoder('utf-16le').decode(b);
  if (starts(b, 0xfe, 0xff)) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

function csvRows(text: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = ''; }
    else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows.filter((r) => r.some((v) => v.trim()));
}

const page = (html: string) => new DOMParser().parseFromString(html, 'text/html').body;

function plainPage(text: string): HTMLElement {
  const root = page('<pre></pre>');
  const pre = root.firstElementChild!;
  pre.textContent = text;
  // Text lined up in columns only lines up in a fixed-width font.
  const lines = text.split('\n').filter((l) => l.trim());
  const aligned = lines.filter((l) => /\S {3,}\S|\S\t+\S|[|+]--|^\s{4,}\S/.test(l)).length;
  pre.setAttribute(aligned > lines.length * 0.15 ? 'data-plain' : 'data-prose', '');
  return root;
}

/** Works out what a file really is from its contents, then returns it as a PDF. */
export async function openAsPdf(file: File, onProgress?: (done: number, total: number) => void): Promise<Opened> {
  const buffer = await file.arrayBuffer();
  const b = new Uint8Array(buffer);
  const ext = EXT.exec(file.name)?.[1].toLowerCase() ?? '';
  const name = `${file.name.replace(/\.(pdf|docx?|pptx?|xlsx|xlsm|txt|md|markdown|csv|log)$/i, '') || 'Document'}.pdf`;
  const result = (bytes: Uint8Array, textOnly = false): Opened => ({ name, bytes, converted: true, textOnly });

  const head = new TextDecoder('latin1').decode(b.subarray(0, 1024));
  if (head.includes('%PDF-') || ext === 'pdf' || (!ext && file.type === 'application/pdf')) return { name, bytes: b, converted: false, textOnly: false };
  if (!b.length) throw new Error(`${file.name} is empty`);

  if (starts(b, 0x50, 0x4b, 3, 4)) {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buffer);
    if (zip.file('word/document.xml')) return result(await (await import('./docx')).convertDocxToPdf(buffer));
    if (zip.file('ppt/presentation.xml')) return result(await (await import('./pptx')).convertPptxToPdf(buffer, onProgress));
    if (zip.file('xl/workbook.xml')) {
      const { root, wide } = await (await import('./xlsx')).xlsxToHtml(zip);
      return result(await (await import('./flow')).htmlToPdf(root, wide ? [842, 595] : undefined));
    }
    throw new Error(`${file.name} is a type of file this app cannot open`);
  }
  if (starts(b, 0xd0, 0xcf, 0x11, 0xe0)) {
    const old = await import('./legacy');
    const files = old.readCompoundFile(b);
    if (files.has('EncryptedPackage')) throw new Error(`${file.name} has a password. Remove it in Office first.`);
    if (files.has('Workbook') || files.has('Book')) throw new Error(`${file.name} is too old a type of Excel file. Save it as .xlsx first.`);
    const { htmlToPdf } = await import('./flow');
    if (files.has('WordDocument')) return result(await htmlToPdf(page(old.docToHtml(files))), true);
    if (files.has('PowerPoint Document')) return result(await htmlToPdf(page(old.pptToHtml(files)), [720, 540]), true);
    throw new Error(`${file.name} is a type of file this app cannot open`);
  }
  if (head.startsWith('{\\rtf')) throw new Error(`${file.name} is an RTF file. Save it as .docx or .pdf first.`);

  const known = /^(txt|md|markdown|csv|log)$/.test(ext) || file.type.startsWith('text/');
  const utf16 = starts(b, 0xff, 0xfe) || starts(b, 0xfe, 0xff);
  if (!known || (!utf16 && b.subarray(0, 4096).includes(0))) throw new Error(`${file.name} is a type of file this app cannot open`);
  if (b.length > 3_000_000) throw new Error(`${file.name} is too long to open (3 MB of text at most)`);
  const text = decodeText(b).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error(`${file.name} is empty`);
  const { htmlToPdf } = await import('./flow');
  if (/^(md|markdown)$/.test(ext) || file.type === 'text/markdown') {
    const { marked } = await import('marked');
    return result(await htmlToPdf(page(await marked.parse(text, { gfm: true }))));
  }
  if (ext === 'csv' || file.type === 'text/csv') {
    const root = page('<table></table>');
    const table = root.firstElementChild!;
    for (const [i, row] of csvRows(text).entries()) {
      const tr = document.createElement('tr');
      for (const v of row) tr.append(Object.assign(document.createElement(i ? 'td' : 'th'), { textContent: v }));
      table.append(tr);
    }
    return result(await htmlToPdf(root));
  }
  return result(await htmlToPdf(plainPage(text)));
}
