import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, docNamed, docs, fill, out, pdfImages, pdfInfo, seeText, start, suite, upload } from './lib.mjs';

const part = process.argv[2] || 'a';
const app = await start();
const page = await app.open();
const f = (n) => path.join(out, n);
const tool = async (name, file) => {
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 20000 });
  await click(page, 'Tools', { exact: true });
  await page.evaluate((n) => [...document.querySelectorAll('main button')].find((b) => b.querySelector('b')?.innerText === n).click(), name);
  await page.waitForSelector('[role=dialog]');
  if (file) {
    const id = (await docNamed(page, file)).id;
    await fill(page, '[role=dialog] select', id);
  }
};
const importPdf = async (...names) => {
  await tool('Open file');
  await upload(page, 'input[type=file][accept*="pdf"]', ...names.map(f));
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Open file').click());
  await seeText(page, `Added ${names.length} file`);
};
const text = async (name, pw) => (await pdfInfo((await docNamed(page, name)).bytes, pw)).map((p) => p.text);

const A = [
  ['import keeps the file byte for byte', async () => {
    await importPdf('sample.pdf', 'mixed.pdf', 'turned.pdf', 'form.pdf');
    const d = await docNamed(page, 'sample.pdf');
    assert.ok(Buffer.from(d.bytes).equals(fs.readFileSync(f('sample.pdf'))));
    assert.equal(d.pages, 4);
    assert.equal(d.isBlob, true);
  }],
  ['a damaged PDF is refused with a clear message', async () => {
    await tool('Open file');
    await upload(page, 'input[type=file][accept*="pdf"]', f('broken.pdf'));
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Open file').click());
    await seeText(page, 'damaged or cannot be read');
    await click(page, 'Close', { exact: true });
  }],
  ['compress shrinks pictures and keeps text selectable', async () => {
    await tool('Compress', 'mixed.pdf');
    await click(page, 'Medium');
    await click(page, 'Compress & Preview');
    await click(page, 'Save as new');
    await seeText(page, 'Saved mixed_compressed.pdf');
    const d = await docNamed(page, 'mixed_compressed.pdf');
    const src = fs.statSync(f('mixed.pdf')).size;
    assert.ok(d.sizeBytes < src * 0.6, `${d.sizeBytes} of ${src}`);
    assert.match((await pdfInfo(d.bytes))[0].text, /Selectable caption/);
  }],
  ['compress to a target size reaches it', async () => {
    await tool('Compress', 'mixed.pdf');
    await click(page, 'Target file size');
    await click(page, '100 KB');
    await click(page, 'Compress & Preview');
    await click(page, 'Save as new', { timeout: 60000 });
    await seeText(page, 'Saved mixed_compressed (2).pdf');
    const d = await docNamed(page, 'mixed_compressed (2).pdf');
    assert.ok(d.sizeBytes <= 100 * 1024, `${d.sizeBytes}`);
  }],
  ['merge', async () => {
    await tool('Merge');
    await page.$$eval('[role=dialog] input[type=checkbox]', (b) => b.filter((x) => x.checked).forEach((x) => x.click()));
    for (const n of ['turned.pdf', 'sample.pdf'])
      await page.$$eval('[role=dialog] input[type=checkbox]', (b, n) => b.find((x) => x.nextElementSibling.innerText === n).click(), n);
    await click(page, 'Merge 2 PDFs');
    await seeText(page, 'Merged into');
    const t = await text('Merged_Document.pdf');
    assert.equal(t.length, 5);
    assert.match(t[0], /turned page/);
    assert.match(t[4], /number 4/);
  }],
  ['split by ranges', async () => {
    await tool('Split', 'sample.pdf');
    await fill(page, 'input[placeholder="e.g. 1-2, 3"]', '1-3, 4');
    await click(page, 'Split PDF');
    await seeText(page, 'Created 2 split');
    assert.equal((await text('sample_part1.pdf')).length, 3);
    assert.match((await text('sample_part2.pdf'))[0], /number 4/);
  }],
  ['export pages as 300 DPI PNG', async () => {
    await tool('PDF to JPG', 'sample.pdf');
    await click(page, 'PNG', { exact: true });
    await click(page, 'Export 4 page(s) to PNG');
    await page.waitForSelector('img[alt="Page 4"]', { timeout: 30000 });
    const dims = await page.$eval('img[alt="Page 1"]', async (i) => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
    assert.ok(Math.abs(dims[0] - 2479) < 3 && Math.abs(dims[1] - 3508) < 3, String(dims));
    await click(page, 'Download all as ZIP');
    await seeText(page, 'Images saved');
    await click(page, 'Close', { exact: true });
  }],
  ['enhance applies a filter and keeps text searchable', async () => {
    await tool('Enhance PDF', 'mixed.pdf');
    await page.waitForFunction(() => document.querySelector('canvas[aria-label=Preview]')?.width > 300);
    await click(page, 'Invert');
    await new Promise((r) => setTimeout(r, 400));
    await page.screenshot({ path: f('shot_enhance.png') });
    await click(page, 'Save as new PDF');
    await seeText(page, 'Saved mixed_enhanced.pdf', 60000);
    const d = await docNamed(page, 'mixed_enhanced.pdf');
    const [img] = await pdfImages(d.bytes);
    assert.equal(Math.max(img.width, img.height), 3300);
    assert.match((await pdfInfo(d.bytes))[0].text, /Selectable caption/);
  }],
  ['convert a Word file, including Hindi text', async () => {
    await tool('Office to PDF');
    await upload(page, 'input[type=file][accept*=docx]', f('letter.docx'));
    await click(page, 'Convert to PDF');
    await seeText(page, 'Converted letter.pdf');
    const d = await docNamed(page, 'letter.pdf');
    const t = (await pdfInfo(d.bytes)).map((p) => p.text);
    assert.ok(t.length >= 2, `${t.length} pages`);
    assert.match(t[0], /Bold opening.*Cell A.*Cell B/);
    assert.match(t.join(' '), /Paragraph 80/);
    assert.ok((await pdfImages(d.bytes)).length >= 1, 'Hindi text missing');
    fs.writeFileSync(f('letter_out.pdf'), d.bytes);
  }],
];

const B = [
  ['import', () => importPdf('sample.pdf', 'turned.pdf', 'form.pdf')],
  ['delete pages, then undo', async () => {
    await tool('Delete pages', 'sample.pdf');
    await click(page, 'Page 2');
    await click(page, 'Delete 1 page(s)');
    await seeText(page, 'Deleted 1 page(s)');
    assert.equal((await docNamed(page, 'sample.pdf')).pages, 3);
    await click(page, 'Undo', { exact: true });
    await seeText(page, 'Change undone');
    assert.equal((await docNamed(page, 'sample.pdf')).pages, 4);
  }],
  ['organize: reverse the pages', async () => {
    await tool('Organize', 'sample.pdf');
    await click(page, 'Reverse');
    await new Promise((r) => setTimeout(r, 500));
    await page.screenshot({ path: f('shot_organize.png') });
    await click(page, 'Save new order');
    await seeText(page, 'Pages reorganized');
    assert.match((await text('sample.pdf'))[0], /number 4/);
    await click(page, 'Undo', { exact: true });
    await seeText(page, 'Change undone');
  }],
  ['rotate', async () => {
    await tool('Rotate', 'sample.pdf');
    await click(page, 'Rotate all');
    await click(page, 'Save rotated pages');
    await seeText(page, 'Saved rotated pages');
    assert.deepEqual((await pdfInfo((await docNamed(page, 'sample.pdf')).bytes)).map((p) => p.rotate), [90, 90, 90, 90]);
    await click(page, 'Undo', { exact: true });
    await seeText(page, 'Change undone');
  }],
  ['blank page', async () => {
    await tool('Blank page', 'turned.pdf');
    await click(page, 'Insert blank page');
    await seeText(page, 'Inserted blank page');
    const p = await pdfInfo((await docNamed(page, 'turned.pdf')).bytes);
    assert.deepEqual(p.map((x) => [x.w, x.h]), [[595, 842], [595, 842]]);
    await click(page, 'Undo', { exact: true });
    await seeText(page, 'Change undone');
  }],
  ['watermark is centred, also on a turned page', async () => {
    for (const name of ['sample.pdf', 'turned.pdf']) {
      await tool('Watermark', name);
      await click(page, 'Apply watermark');
      await seeText(page, 'Watermark applied');
      const d = await docNamed(page, name);
      fs.writeFileSync(f(`wm_${name}`), d.bytes);
      const [p] = await pdfInfo(d.bytes);
      const it = p.items.find((i) => i.str === 'CONFIDENTIAL');
      const [a, b, , , x, y] = it.transform;
      const len = Math.hypot(a, b);
      const cx = x + (a / len) * (it.width / 2), cy = y + (b / len) * (it.width / 2);
      const [W, H] = name === 'turned.pdf' ? [842, 595] : [595, 842];
      assert.ok(Math.hypot(cx - W / 2, cy - H / 2) < 20, `${name}: ${cx},${cy}`);
      await click(page, 'Undo', { exact: true });
      await seeText(page, 'Change undone');
    }
  }],
  ['page numbers, header and footer', async () => {
    await tool('Page numbers', 'sample.pdf');
    await click(page, 'Add page numbers');
    await seeText(page, 'Page numbers added');
    await tool('Header & footer', 'sample.pdf');
    await fill(page, 'input[placeholder="Text at the top"]', 'Acme शीर्षक');
    await click(page, 'Add to every page');
    await seeText(page, 'Header and footer added');
    const t = await text('sample.pdf');
    assert.match(t[1], /Page 2 of 4/);
    assert.match(t[2], /3 \/ 4/);
    const hd = await docNamed(page, 'sample.pdf');
    fs.writeFileSync(f('header_out.pdf'), hd.bytes);
    assert.ok((await pdfImages(hd.bytes)).length >= 1, 'Hindi header missing');
  }],
  ['signature is placed on the page', async () => {
    await tool('Signature', 'sample.pdf');
    await click(page, 'Draw or pick');
    const c = await page.waitForSelector('canvas.touch-none');
    const r = await c.boundingBox();
    await page.mouse.move(r.x + 40, r.y + 40); await page.mouse.down();
    for (let i = 0; i < 12; i++) await page.mouse.move(r.x + 40 + i * 16, r.y + 40 + (i % 2) * 40);
    await page.mouse.up();
    await click(page, 'Save & Place');
    await page.waitForSelector('img[alt="Signature position"]');
    await new Promise((q) => setTimeout(q, 500));
    await page.screenshot({ path: f('shot_sign.png') });
    await click(page, 'Embed signature');
    await seeText(page, 'Signature added');
    const imgs = await pdfImages((await docNamed(page, 'sample.pdf')).bytes);
    assert.ok(imgs.some((i) => i.width > 500), JSON.stringify(imgs.map((i) => i.width)));
  }],
  ['crop', async () => {
    await tool('Crop PDF', 'turned.pdf');
    await page.waitForSelector('img[alt="First page"]');
    await page.$$eval('[role=dialog] input[type=range]', (r) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r[0], '0.2');
      r[0].dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(page, 'Crop all pages');
    await seeText(page, 'Pages cropped');
    const [p] = await pdfInfo((await docNamed(page, 'turned.pdf')).bytes);
    assert.deepEqual([p.w, p.h], [476, 842]);
  }],
  ['pages per sheet', async () => {
    await tool('Pages per sheet', 'sample.pdf');
    await click(page, '4 per sheet');
    await click(page, 'Create new PDF');
    await seeText(page, 'Saved sample_4up.pdf');
    const t = await text('sample_4up.pdf');
    assert.equal(t.length, 1);
    assert.match(t[0], /number 1.*number 4/);
  }],
  ['flatten a form', async () => {
    await tool('Flatten PDF', 'form.pdf');
    await click(page, 'Flatten form');
    await seeText(page, 'Saved form_flattened.pdf');
    assert.match((await text('form_flattened.pdf'))[0], /Filled answer/);
  }],
  ['password really encrypts, and unlock removes it', async () => {
    await tool('Password', 'sample.pdf');
    await fill(page, 'input[placeholder^="Password"]', 'secret99');
    await fill(page, 'input[placeholder^="Confirm"]', 'secret99');
    await click(page, 'Encrypt & lock PDF');
    await seeText(page, 'Encrypted sample.pdf');
    const d = await docNamed(page, 'sample.pdf');
    await assert.rejects(pdfInfo(d.bytes), /password/i);
    assert.match((await pdfInfo(d.bytes, 'secret99'))[0].text, /number 1/);
    assert.equal(d.extractedText, '');
    assert.equal(d.thumbnailDataUrl, null);
    await tool('Watermark', 'sample.pdf');
    await click(page, 'Remove the password first');
    await fill(page, '[role=dialog] input[type=password]', 'wrong');
    await click(page, 'Remove password', { exact: true });
    await seeText(page, 'Incorrect password');
    await fill(page, '[role=dialog] input[type=password]', 'secret99');
    await click(page, 'Remove password', { exact: true });
    await seeText(page, 'Password removed');
    assert.match((await text('sample.pdf'))[0], /number 1/);
  }],
  ['rename', async () => {
    await tool('Rename', 'form.pdf');
    await fill(page, '[role=dialog] input[type=text]', 'Signed form');
    await click(page, 'Rename PDF');
    await seeText(page, 'Renamed to Signed form.pdf');
    assert.ok((await docs(page)).some((d) => d.name === 'Signed form.pdf'));
  }],
];
await suite(`tools-${part}`, app, part === 'a' ? A : B);
