// Opens one file of every supported type, and marks text in the reader.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, docNamed, docs, out, pdfImages, pdfInfo, root, seeText, start, suite, upload } from './lib.mjs';

const app = await start();
const page = await app.open();
const sample = (n) => path.join(root, 'tests', 'e2e', 'samples', n);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const inDialog = (label) => page.evaluate((l) => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === l).click(), label);
const home = async () => {
  for (let i = 0; i < 6 && await page.$('[role=dialog]'); i++) { await page.keyboard.press('Escape'); await wait(250); }
};
const pick = async (...files) => {
  await home();
  await click(page, 'Create', { exact: true });
  await click(page, 'Open a file');
  await upload(page, '[role=dialog] input[type=file]', ...files);
  await inDialog('Open file');
};
/** Opens a file, waits until the reader shows it, and returns its text page by page. */
const read = async (file, name) => {
  await pick(sample(file));
  await page.waitForSelector(`[aria-label="Reading ${name}"]`, { timeout: 9000 });
  await page.waitForFunction(() => document.querySelector('[data-page="1"] canvas')?.width > 100, { timeout: 15000 });
  const d = await docNamed(page, name);
  fs.writeFileSync(path.join(out, `open_${file}.pdf`), d.bytes);
  return pdfInfo(d.bytes);
};
const drag = async (n, x0, y0, x1, y1) => {
  await page.$eval(`[data-page="${n}"]`, (e) => e.scrollIntoView({ block: 'start' }));
  await wait(200);
  const b = await (await page.$(`[data-page="${n}"]`)).boundingBox();
  await page.mouse.move(b.x + b.width * x0, b.y + b.height * y0);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1, { steps: 5 });
  await page.mouse.up();
};

await suite('formats', app, [
  ['Markdown: headings, lists, code, table', async () => {
    const [p] = await read('notes.md', 'notes.pdf');
    for (const t of ['Study notes', 'A bold idea with emphasis', 'inline code', 'nested point', '[x] done', 'return a + b;', '1 when they differ', 'Last line.'])
      assert.ok(p.text.includes(t), `${t} missing: ${p.text}`);
    assert.ok(!/\*\*|```|^#/.test(p.text), 'raw Markdown marks left');
  }],
  ['plain text (UTF-16) over several pages', async () => {
    const p = await read('plain.txt', 'plain.pdf');
    assert.ok(p.length >= 2);
    assert.match(p.map((x) => x.text).join(' '), /Shopping list.*Milk and bread.*Line 89 of/);
  }],
  ['CSV becomes a table', async () => {
    const [p] = await read('marks.csv', 'marks.pdf');
    assert.match(p.text, /Name Subject Marks Rao, A Physics 91 Lee Maths 84/);
  }],
  ['Word .docx', async () => { assert.match((await read('SampleDoc.docx', 'SampleDoc.pdf')).map((x) => x.text).join(' '), /I am a test document/); }],
  ['old Word .doc, with and without a table', async () => {
    assert.match((await read('simple-table.doc', 'simple-table.pdf'))[0].text, /\w+/);
    await pick(sample('SampleDoc.doc')); // same name as the .docx above, so the app asks
    await click(page, 'Keep both');
    await page.waitForSelector('[aria-label^="Reading SampleDoc"]', { timeout: 9000 });
    await seeText(page, 'showing its text only');
    const d = (await docs(page)).filter((x) => x.name.startsWith('SampleDoc'));
    assert.equal(d.length, 2);
    assert.match((await pdfInfo(d[0].bytes))[0].text, /I am a test document/);
  }],
  ['PowerPoint .pptx keeps slide size, text, table and picture', async () => {
    const p = await read('adder.pptx', 'adder.pdf');
    assert.equal(p.length, 4);
    assert.deepEqual([p[0].w, p[0].h], [960, 540]);
    assert.match(p[0].text, /Digital Electronics.*Half adder/);
    assert.match(p[1].text, /Works on one bit only/);
    assert.match(p[2].text, /XOR gate/);
    assert.match(p[2].text, /Carry/);
    assert.equal((await pdfImages((await docNamed(page, 'adder.pdf')).bytes)).length, 1);
    const s = await read('SampleShow.pptx', 'SampleShow.pdf');
    assert.match(s.map((x) => x.text).join(' '), /This bit is in italic green This is the second slide.*Especially in a different font/);
  }],
  ['old PowerPoint .ppt', async () => {
    const p = await read('basic_test_ppt_file.ppt', 'basic_test_ppt_file.pdf');
    assert.equal(p.length, 2);
    assert.match(p[0].text, /This is a test title/);
    assert.match(p[1].text, /This is the title on page 2/);
  }],
  ['the Open button in the message opens the file just added', async () => {
    await pick(sample('notes.md'), sample('marks.csv'));
    await click(page, 'Keep both');
    await wait(400);
    await click(page, 'Keep both');
    await seeText(page, 'Added 2 files');
    await click(page, 'Open', { exact: true });
    await page.waitForSelector('[aria-label^="Reading marks"]', { timeout: 9000 });
  }],
  ['a file of an unknown type is refused by name', async () => {
    await pick(path.join(out, 'photo.jpg'));
    await seeText(page, 'cannot open');
  }],
  ['highlight and underline follow the words and are saved in colour', async () => {
    await home();
    await click(page, 'Files', { exact: true });
    await page.$$eval('main div[role=button]', (r) => r.find((e) => e.innerText.includes('plain.pdf')).click());
    await page.waitForFunction(() => document.querySelector('[data-page="1"] canvas')?.width > 100);
    await click(page, 'Highlight', { exact: true });
    await wait(700);
    await click(page, 'Green highlight');
    const name = 'plain.pdf';
    const id = (await docNamed(page, name)).id;
    const marks = () => page.evaluate(async (id) => {
      const db = await new Promise((r) => { const q = indexedDB.open('pdf_reader_maker_db'); q.onsuccess = () => r(q.result); });
      const a = await new Promise((r) => { const q = db.transaction('annotations').objectStore('annotations').getAll(); q.onsuccess = () => r(q.result); });
      db.close();
      return a.filter((x) => x.documentId === id);
    }, id);
    const [p] = await pdfInfo((await docNamed(page, name)).bytes);
    const at = (t) => { const i = p.items.find((x) => x.str.startsWith(t)); return { x0: i.transform[4] / p.w, x1: (i.transform[4] + i.width) / p.w, y: 1 - (i.transform[5] + 3) / p.h }; };
    const one = at('Line 3 '), two = at('Line 5 ');
    await drag(1, one.x0 + 0.05, one.y, two.x0 + 0.1, two.y);
    await seeText(page, 'Highlight added');
    const [h] = await marks();
    assert.equal(h.color, '#4ade80');
    assert.equal(h.rects.length, 3, 'one box per line');
    assert.ok(Math.abs(h.rects[1].x - one.x0) < 0.01 && Math.abs(h.rects[1].x + h.rects[1].width - at('Line 4 ').x1) < 0.02, 'middle line is marked end to end');
    await click(page, 'Underline', { exact: true });
    await click(page, 'Red underline');
    const u = at('Line 8 ');
    await drag(1, u.x0 + 0.01, u.y, u.x1 - 0.01, u.y);
    await seeText(page, 'Underline added');
    await wait(300);
    await page.screenshot({ path: path.join(out, 'shot_marks.png') });
    await click(page, 'Save to PDF');
    await seeText(page, 'saved into the PDF');
    assert.equal((await marks()).length, 0);
    const d = await docNamed(page, name);
    fs.writeFileSync(path.join(out, 'marks_out.pdf'), d.bytes);
    assert.match((await pdfInfo(d.bytes))[0].text, /Line 5 of/);
  }],
]);
