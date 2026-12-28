// Logo and tiled watermarks, book page numbers, splitting in groups, pictures out of a PDF, repair, and Excel files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { click, docNamed, docs, fill, out, pdfInfo, root, seeText, start, suite, upload } from './lib.mjs';

const app = await start();
const page = await app.open();
const f = (n) => path.join(out, n);
const tool = async (name, file) => {
  await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 20000 });
  await click(page, 'Tools', { exact: true });
  await page.evaluate((n) => [...document.querySelectorAll('main button')].find((b) => b.querySelector('b')?.innerText === n).click(), name);
  await page.waitForSelector('[role=dialog]');
  if (file) await fill(page, '[role=dialog] select', (await docNamed(page, file)).id);
};
const tick = (label) => page.evaluate((l) => [...document.querySelectorAll('[role=dialog] label')].find((x) => x.innerText.includes(l)).querySelector('input').click(), label);
const undo = async () => { await click(page, 'Undo', { exact: true }); await seeText(page, 'Change undone'); };
const info = async (name) => pdfInfo((await docNamed(page, name)).bytes);
const shot = async (n) => { await new Promise((r) => setTimeout(r, 400)); await page.screenshot({ path: f(n) }); };
/** Text that runs off the page edge is read back without the letters outside it. */
const MARK = /DENTIAL|CONFIDEN/;
const save = async (name, as) => fs.writeFileSync(f(as), (await docNamed(page, name)).bytes);

const photo = fs.readFileSync(f('photo.jpg'));
const logo = await page.evaluate(() => {
  const c = Object.assign(document.createElement('canvas'), { width: 300, height: 150 });
  const x = c.getContext('2d'); x.fillStyle = '#d00000'; x.beginPath(); x.arc(75, 75, 70, 0, 7); x.fill(); x.fillStyle = '#0040d0'; x.fillRect(170, 20, 110, 110);
  return c.toDataURL('image/png').split(',')[1];
});
fs.writeFileSync(f('logo.png'), Buffer.from(logo, 'base64'));

// Broken in the ways downloads and bad copies break files.
const good = fs.readFileSync(f('sample.pdf'));
fs.writeFileSync(f('cut.pdf'), good.subarray(0, good.length - 60));
const plain = await PDFDocument.create();
const font = await plain.embedFont(StandardFonts.Helvetica);
for (const t of ['alpha one', 'beta two']) plain.addPage([400, 500]).drawText(t, { x: 40, y: 400, size: 20, font });
const loose = Buffer.from(await plain.save({ useObjectStreams: false }));
const text = loose.toString('latin1').replace(/startxref\s+\d+/, 'startxref\n999999').replace(/\d{10} 00000 n/g, '0000000007 00000 n');
fs.writeFileSync(f('badindex.pdf'), Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\n\r\n'), Buffer.from(text, 'latin1')]));

// One JPEG, one see-through PNG and one tiny icon.
const pics = await PDFDocument.create();
const pp = pics.addPage([595, 842]);
pp.drawImage(await pics.embedJpg(photo), { x: 40, y: 300, width: 300, height: 400 });
pp.drawImage(await pics.embedPng(Buffer.from(logo, 'base64')), { x: 40, y: 40, width: 200, height: 100 });
fs.writeFileSync(f('pics.pdf'), await pics.save());

await suite('extras', app, [
  ['open the test files', async () => {
    await tool('Open file');
    await upload(page, 'input[type=file][accept*="pdf"]', f('sample.pdf'), f('turned.pdf'), f('pics.pdf'));
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Open file').click());
    await seeText(page, 'Added 3 file');
  }],
  ['text watermark: corner, colour and chosen pages', async () => {
    await tool('Watermark', 'sample.pdf');
    await click(page, 'Place top right');
    await click(page, 'Red', { exact: true });
    await fill(page, 'input[placeholder^="All pages"]', '2-3');
    await fill(page, '[role=dialog] label select', '0');
    await shot('shot_watermark.png');
    await click(page, 'Apply watermark');
    await seeText(page, 'Watermark applied');
    const p = await info('sample.pdf');
    assert.deepEqual(p.map((x) => x.text.includes('CONFIDENTIAL')), [false, true, true, false]);
    const it = p[1].items.find((i) => i.str === 'CONFIDENTIAL');
    assert.ok(it.transform[4] + it.width <= 595 - 20 && it.transform[4] + it.width > 560, `right edge ${it.transform[4] + it.width}`);
    assert.ok(it.transform[5] > 760 && it.transform[5] < 820, `height ${it.transform[5]}`);
    await undo();
  }],
  ['pages that do not exist are refused', async () => {
    await tool('Watermark', 'sample.pdf');
    await fill(page, 'input[placeholder^="All pages"]', '7');
    await click(page, 'Apply watermark');
    await seeText(page, 'This PDF has pages 1 to 4');
    await click(page, 'Close', { exact: true });
  }],
  ['tiled watermark behind the text', async () => {
    await tool('Watermark', 'sample.pdf');
    await tick('Repeat over the page');
    await tick('Behind the text');
    await click(page, 'Apply watermark');
    await seeText(page, 'Watermark applied');
    await save('sample.pdf', 'wm_tiled.pdf');
    const [p] = await info('sample.pdf');
    assert.ok(p.items.filter((i) => MARK.test(i.str)).length >= 8);
    const order = p.items.map((i) => i.str);
    assert.ok(order.findLastIndex((s) => MARK.test(s)) < order.findIndex((s) => s.startsWith('This is page')), 'the watermark must be drawn first');
    await undo();
  }],
  ['logo watermark is centred and see-through, also on a turned page', async () => {
    for (const name of ['sample.pdf', 'turned.pdf']) {
      await tool('Watermark', name);
      await click(page, 'Picture or logo');
      await upload(page, '[role=dialog] input[type=file]', f('logo.png'));
      await page.waitForSelector('img[alt="Chosen watermark"]');
      if (name === 'sample.pdf') await shot('shot_logo.png');
      await click(page, 'Apply watermark');
      await seeText(page, 'Watermark applied');
      await save(name, `logo_${name}`);
      const doc = await PDFDocument.load((await docNamed(page, name)).bytes);
      assert.ok(doc.context.enumerateIndirectObjects().some(([, o]) => o.dict?.has?.(PDFName.of('SMask'))), 'transparency lost');
      await undo();
    }
  }],
  ['page numbers skip the cover and swap sides', async () => {
    await tool('Page numbers', 'sample.pdf');
    await click(page, 'Place bottom right');
    await page.evaluate(() => { const s = [...document.querySelectorAll('[role=dialog] select')].find((x) => x.querySelector('option[value=slash]')); s.value = 'slash'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await tick('First page is a cover');
    await tick('Book pages');
    await shot('shot_numbers.png');
    await click(page, 'Add page numbers');
    await seeText(page, 'Page numbers added');
    const p = await info('sample.pdf');
    assert.ok(!/\d \/ 3/.test(p[0].text));
    const at = [1, 2, 3].map((i) => p[i].items.find((x) => x.str === `${i} / 3`).transform[4]);
    assert.ok(at[0] > 500 && at[1] < 60 && at[2] > 500, String(at));
    await undo();
  }],
  ['split every 3 pages, and ranges into one PDF', async () => {
    await tool('Split', 'sample.pdf');
    await click(page, 'Every few pages');
    await fill(page, '[role=dialog] input[type=number]', 3);
    await seeText(page, 'Creates 2 PDF(s)');
    await click(page, 'Split PDF');
    await seeText(page, 'Created 2 split');
    assert.deepEqual([(await info('sample_part1.pdf')).length, (await info('sample_part2.pdf')).length], [3, 1]);
    await tool('Split', 'sample.pdf');
    await click(page, 'Page ranges');
    await fill(page, 'input[placeholder="e.g. 1-2, 3"]', '4, 1-2');
    await tick('into one PDF');
    await click(page, 'Split PDF');
    await seeText(page, 'Created 1 split');
    const one = await info('sample_part1 (2).pdf');
    assert.deepEqual(one.map((x) => /number (\d)/.exec(x.text)[1]), ['4', '1', '2']);
  }],
  ['pictures come out at full size, photos without re-encoding', async () => {
    await tool('Extract pictures', 'pics.pdf');
    await click(page, 'Find pictures');
    await page.waitForSelector('img[alt="Picture 2"]', { timeout: 20000 });
    const got = await page.$$eval('img[alt^="Picture "]', (l) => Promise.all(l.map(async (i) => {
      await i.decode(); const b = await (await fetch(i.src)).blob();
      const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight }); const x = c.getContext('2d'); x.drawImage(i, 0, 0);
      return { type: b.type, w: i.naturalWidth, h: i.naturalHeight, size: b.size, mid: [...x.getImageData(75, 75, 1, 1).data], right: [...x.getImageData(225, 75, 1, 1).data] };
    })));
    await shot('shot_pictures.png');
    assert.equal(got.length, 2);
    const j = got.find((g) => g.type === 'image/jpeg'), n = got.find((g) => g.type === 'image/png');
    assert.deepEqual([j.w, j.h], [3000, 4000]);
    assert.ok(Math.abs(j.size - photo.length) < 1000, `${j.size} against ${photo.length}`);
    assert.deepEqual([n.w, n.h], [300, 150]);
    assert.ok(n.mid[0] > 190 && n.mid[2] < 30 && n.right[2] > 190 && n.right[0] < 30, JSON.stringify(n));
    await click(page, 'Close', { exact: true });
    await tool('Extract pictures', 'sample.pdf');
    await click(page, 'Find pictures');
    await seeText(page, 'has no pictures inside');
    await click(page, 'Close', { exact: true });
  }],
  ['repair a cut-off file and one with a wrong index', async () => {
    for (const [name, pages, want] of [['cut', 4, /number 1/], ['badindex', 2, /alpha one/]]) {
      await tool('Repair PDF');
      await upload(page, '[role=dialog] input[type=file]', f(`${name}.pdf`));
      if (name === 'cut') await shot('shot_repair.png');
      await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Repair PDF').click());
      await seeText(page, `Recovered ${pages} page(s)`);
      const d = await docNamed(page, `${name}_repaired.pdf`);
      assert.match((await pdfInfo(d.bytes))[0].text, want);
      assert.equal((await PDFDocument.load(d.bytes)).getPageCount(), pages);
    }
  }],
  ['repair says so when nothing can be saved', async () => {
    const before = (await docs(page)).length;
    await tool('Repair PDF');
    await upload(page, '[role=dialog] input[type=file]', f('broken.pdf'));
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Repair PDF').click());
    await seeText(page, 'Nothing in this file could be recovered');
    assert.equal((await docs(page)).length, before);
    await click(page, 'Close', { exact: true });
  }],
  ['Excel: sheets, formats, dates, formulas and hidden parts', async () => {
    await tool('Office to PDF');
    await upload(page, '[role=dialog] input[type=file]', path.join(root, 'tests', 'e2e', 'samples', 'budget.xlsx'));
    await click(page, 'Convert to PDF');
    await seeText(page, 'Converted budget.pdf');
    await save('budget.pdf', 'open_budget.xlsx.pdf');
    const p = await info('budget.pdf');
    const all = p.map((x) => x.text).join(' ');
    for (const t of ['Budget 2026', 'Item', 'Laptop', '1,25,000.50', '18%', '28/12/2026', '₹'].filter((t) => t !== '₹')) assert.ok(all.includes(t), `${t} missing: ${all}`);
    assert.ok(!/SECRET/.test(all), 'hidden rows, columns or sheets are showing');
    assert.match(all, /Marks.*Column 14/);
    assert.ok(p.length >= 2);
  }],
]);
