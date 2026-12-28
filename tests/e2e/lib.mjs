import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const out = process.env.E2E_OUT || path.join(os.tmpdir(), 'pdf-reader-maker-e2e');
fs.mkdirSync(out, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.json': 'application/json' };

export async function start({ args = [] } = {}) {
  const server = http.createServer((req, res) => {
    const p = path.join(root, 'dist', decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const f = fs.existsSync(p) && fs.statSync(p).isFile() ? p : path.join(root, 'dist', 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', ...args] });
  const problems = [];
  const outside = [];
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'prm-dl-'));

  async function open(prepare) {
    const page = await browser.newPage();
    await page.setViewport({ width: 412, height: 892, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !r.url().startsWith(url)) outside.push(r.url()); });
    page.on('dialog', (d) => d.accept());
    if (prepare) await prepare(page, url);
    await page.goto(url);
    await page.waitForFunction(() => document.body.innerText.includes('Home') || document.body.innerText.includes('App Locked'), { timeout: 20000 });
    return page;
  }
  return { url, browser, problems, outside, downloads, open, stop: async () => { await browser.close(); server.close(); } };
}

/** Wait for a visible button (or field) by its text or label, then use it. */
export async function click(page, name, { exact = false, timeout = 15000 } = {}) {
  const h = await page.waitForFunction((name, exact) => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const all = [...document.querySelectorAll('button,[role=button],[role=switch]')]
      .filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').filter((e) => !e.disabled);
    const hit = (e) => [norm(e.innerText), norm(e.getAttribute('aria-label'))].some((t) => (exact ? t === name : t.includes(name)));
    // Overlays come last in the document, so prefer the last match.
    return all.filter(hit).pop() || null;
  }, { timeout, polling: 100 }, name, exact).catch(() => { throw new Error(`No button "${name}"`); });
  await h.evaluate((e) => { e.scrollIntoView({ block: 'center' }); e.click(); });
}

export async function seeText(page, text, timeout = 30000) {
  await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout, polling: 60 }, text)
    .catch(async () => { throw new Error(`Never saw "${text}". Toast: ${await page.evaluate(() => document.querySelector('[role=status]')?.innerText)}`); });
}

export async function fill(page, selector, value) {
  await page.waitForSelector(selector);
  await page.$eval(selector, (el, v) => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }, value);
}

export async function upload(page, selector, ...files) {
  const h = await page.waitForSelector(selector);
  await h.uploadFile(...files);
}

/** Every stored document, newest first, with the PDF as bytes. */
export async function docs(page) {
  const list = await page.evaluate(async () => {
    const db = await new Promise((r, j) => { const q = indexedDB.open('pdf_reader_maker_db'); q.onsuccess = () => r(q.result); q.onerror = j; });
    const all = await new Promise((r) => { const q = db.transaction('documents').objectStore('documents').getAll(); q.onsuccess = () => r(q.result); });
    db.close();
    const b64 = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1] || ''); f.readAsDataURL(b); });
    return Promise.all(all.sort((a, b) => b.modifiedAt - a.modifiedAt).map(async (d) => ({
      ...d, isBlob: d.pdfBytes instanceof Blob, pdfBytes: await b64(d.pdfBytes instanceof Blob ? d.pdfBytes : new Blob([d.pdfBytes])),
    })));
  });
  return list.map((d) => ({ ...d, bytes: new Uint8Array(Buffer.from(d.pdfBytes, 'base64')) }));
}
export const docNamed = async (page, name) => (await docs(page)).find((d) => d.name === name);

export async function pdfInfo(bytes, password) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice(), password, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const v = p.getViewport({ scale: 1 });
    const t = await p.getTextContent();
    pages.push({ w: Math.round(v.width), h: Math.round(v.height), rotate: p.rotate, text: t.items.map((x) => x.str).join(' ').replace(/\s+/g, ' ').trim(), items: t.items });
  }
  return pages;
}

export async function pdfImages(bytes) {
  const { PDFDocument, PDFRawStream, PDFName } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().map(([, o]) => o)
    .filter((o) => o instanceof PDFRawStream && o.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image'))
    .map((o) => ({
      width: o.dict.lookup(PDFName.of('Width')).asNumber(), height: o.dict.lookup(PDFName.of('Height')).asNumber(),
      filter: String(o.dict.get(PDFName.of('Filter'))), data: o.getContents(),
    }));
}

/** Runs named checks one after another and keeps going after a failure, so one run shows every problem. */
export async function suite(name, app, checks) {
  let failed = 0;
  for (const [title, fn] of checks) {
    const t = Date.now();
    try {
      await fn();
      console.log(`ok    ${name}: ${title} (${Date.now() - t} ms)`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name}: ${title}\n      ${e.message.split('\n').slice(0, 6).join('\n      ')}`);
    }
  }
  if (app.outside.length) { failed++; console.log(`FAIL  ${name}: contacted the internet: ${[...new Set(app.outside)].join(', ')}`); }
  if (app.problems.length) { failed++; console.log(`FAIL  ${name}: errors logged:\n      ${[...new Set(app.problems)].slice(0, 8).join('\n      ')}`); }
  await app.stop();
  console.log(`${name}: ${checks.length} checks, ${failed} problem(s)`);
  process.exitCode = failed ? 1 : 0;
}
