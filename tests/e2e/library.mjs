import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, docNamed, docs, fill, out, pdfInfo, seeText, start, suite, upload } from './lib.mjs';

const app = await start();
const f = (n) => path.join(out, n);
let page;
const pin = async (v) => { await fill(page, 'input[inputmode=numeric]', v); };
await suite('library', app, [
  ['a version 1 library opens with every file intact', async () => {
    const sample = [...fs.readFileSync(f('sample.pdf'))];
    page = await app.open(async (p, url) => {
      await p.goto(`${url}ocr/worker.min.js`); // same origin, without starting the app
      await p.evaluate(async (bytes) => {
        const db = await new Promise((r) => {
          const q = indexedDB.open('pdf_reader_maker_db', 1);
          q.onupgradeneeded = () => {
            for (const s of ['folders', 'documents', 'bookmarks', 'annotations', 'signatures']) q.result.createObjectStore(s, { keyPath: 'id' });
            q.result.createObjectStore('readingStates', { keyPath: 'documentId' });
            q.result.createObjectStore('settings', { keyPath: 'key' });
          };
          q.onsuccess = () => r(q.result);
        });
        const tx = db.transaction(['folders', 'documents', 'settings'], 'readwrite');
        for (const [id, name, type] of [['folder-personal', 'Personal', 'personal'], ['folder-office', 'Office', 'office'], ['folder-education', 'Education', 'default']])
          tx.objectStore('folders').put({ id, name, type, locked: false, color: 'blue', icon: 'folder', createdAt: 1 });
        tx.objectStore('documents').put({ id: 'old1', folderId: 'folder-education', name: 'Old notes.pdf', pages: 4, sizeBytes: bytes.length, createdAt: 1, modifiedAt: 1, favorite: true, isScan: false, deletedAt: null, thumbnailDataUrl: null, pdfBytes: new Uint8Array(bytes), extractedText: 'x', isPasswordProtected: false });
        tx.objectStore('settings').put({ key: 'app_settings', value: { theme: 'light', defaultCompression: 'medium', pinEnabled: false } });
        await new Promise((r) => { tx.oncomplete = r; });
        db.close();
      }, sample);
    });
    const all = await docs(page);
    assert.equal(all.length, 1, 'no sample files may be added to an existing library');
    assert.equal(all[0].isBlob, true);
    assert.ok(Buffer.from(all[0].bytes).equals(Buffer.from(sample)));
    await page.screenshot({ path: f('shot_home.png') });
    await click(page, 'Settings', { exact: true });
    assert.equal(await page.$eval('select[aria-label^="Default compression"]', (s) => s.value), 'high');
    await page.screenshot({ path: f('shot_settings.png') });
  }],
  ['reader: opens, zooms, searches and saves a highlight', async () => {
    await click(page, 'Files', { exact: true });
    await page.waitForSelector('main div[role=button]');
    await page.$$eval('main div[role=button]', (r) => r.find((e) => e.innerText.includes('Old notes.pdf')).click());
    const w = () => page.$eval('[data-page="1"]', (e) => e.getBoundingClientRect().width);
    await page.waitForFunction(() => document.querySelector('[data-page="1"] canvas')?.width > 100);
    const w1 = await w();
    await click(page, 'Zoom in'); await click(page, 'Zoom in');
    await new Promise((r) => setTimeout(r, 400));
    assert.ok((await w()) > w1 * 1.45, `zoom did nothing: ${w1} -> ${await w()}`);
    await click(page, 'Zoom out'); await click(page, 'Zoom out');
    await click(page, 'Search in PDF');
    await fill(page, 'input[placeholder^="Find text"]', 'number 3');
    await click(page, 'p.3', { exact: true });
    await seeText(page, 'Page 3 of 4');
    await click(page, 'Close search');
    await click(page, 'Highlight', { exact: true });
    await new Promise((r) => setTimeout(r, 900));
    const b = await (await page.$('[data-page="3"]')).boundingBox();
    await page.mouse.move(b.x + b.width * 0.1, b.y + b.height * 0.08); await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.11, { steps: 4 }); await page.mouse.up();
    await seeText(page, 'Highlight added');
    await page.screenshot({ path: f('shot_reader.png') });
    const before = (await docNamed(page, 'Old notes.pdf')).sizeBytes;
    await click(page, 'Save to PDF');
    await seeText(page, 'saved into the PDF');
    const d = await docNamed(page, 'Old notes.pdf');
    assert.notEqual(d.sizeBytes, before);
    assert.equal((await pdfInfo(d.bytes)).length, 4);
    fs.writeFileSync(f('highlight_out.pdf'), d.bytes);
    await page.keyboard.press('Escape'); // same handler as the phone's back button
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-page]'));
  }],
  ['OCR reads a scanned page and makes it searchable', async () => {
    await click(page, 'Create', { exact: true });
    await click(page, 'Image to PDF');
    await upload(page, 'input[type=file][multiple][accept="image/*"]', f('ocr.jpg'));
    await seeText(page, '1 / 1');
    await click(page, 'Done editing');
    await click(page, 'Save PDF', { exact: true });
    await seeText(page, 'Saved Scan_');
    const scan = (await docs(page)).find((d) => d.name.startsWith('Scan_'));
    await click(page, 'Tools', { exact: true });
    await click(page, 'OCR');
    await fill(page, '[role=dialog] select', scan.id);
    await click(page, 'Extract text from PDF');
    await page.waitForSelector('[role=dialog] textarea', { timeout: 60000 });
    const t = await page.$eval('[role=dialog] textarea', (e) => e.value);
    assert.match(t, /QUARTERLY REPORT/);
    assert.ok((t.match(/quick brown fox jumps over the lazy dog/g) || []).length >= 24, t.slice(0, 300));
    await click(page, 'Save searchable PDF');
    await seeText(page, '_searchable.pdf');
    const d = (await docs(page)).find((x) => x.name.endsWith('_searchable.pdf'));
    assert.match((await pdfInfo(d.bytes))[0].text, /quick brown fox/);
  }],
  ['PIN: wrong PIN is refused, repeated misses are slowed, turning it off needs the PIN', async () => {
    await click(page, 'Settings', { exact: true });
    await click(page, 'Toggle PIN lock');
    await page.waitForSelector('input[inputmode=numeric]');
    await page.$$eval('input[inputmode=numeric]', (els) => els.forEach((el) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '2468');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }));
    await click(page, 'Save PIN lock');
    await seeText(page, 'Lock whole app on start');
    await page.$$eval('input[type=checkbox]', (c) => c[0].click());
    await new Promise((r) => setTimeout(r, 300));
    await page.reload();
    await seeText(page, 'App Locked');
    assert.ok(!(await page.evaluate(() => document.querySelector('main').innerText)).includes('Old notes'));
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes('Use biometrics'), 'no fake biometric button');
    await click(page, 'Forgot PIN?');
    await click(page, 'Verify & Reset');
    await seeText(page, 'needs a phone screen lock');
    await pin('1111');
    await click(page, 'Unlock', { exact: true });
    await seeText(page, 'Incorrect PIN');
    await pin('2468');
    await click(page, 'Unlock', { exact: true });
    await seeText(page, 'Home');
    await click(page, 'Settings', { exact: true });
    await click(page, 'Toggle PIN lock');
    await seeText(page, 'Turn off PIN lock');
    for (let i = 0; i < 5; i++) {
      await pin(`111${i}`);
      await click(page, 'Unlock', { exact: true });
      await page.waitForFunction(() => document.querySelector('input[inputmode=numeric]').value === '');
    }
    await pin('2468');
    await click(page, 'Unlock', { exact: true });
    await seeText(page, 'Too many attempts');
    await page.evaluate(() => localStorage.removeItem('pin_tries'));
    await pin('2468');
    await click(page, 'Unlock', { exact: true });
    await seeText(page, 'PIN lock disabled');
  }],
  ['backup and restore', async () => {
    await click(page, 'Export ZIP');
    await seeText(page, 'Backup saved');
    let zip;
    for (let i = 0; i < 40 && !zip; i++) {
      await new Promise((r) => setTimeout(r, 100));
      zip = fs.readdirSync(app.downloads).find((n) => /^PDF_Reader_Maker_Backup_.*\.zip$/.test(n));
    }
    assert.ok(zip, 'no backup file');
    const count = (await docs(page)).length;
    await page.evaluate(async () => {
      const db = await new Promise((r) => { const q = indexedDB.open('pdf_reader_maker_db'); q.onsuccess = () => r(q.result); });
      const tx = db.transaction('documents', 'readwrite'); tx.objectStore('documents').delete('old1');
      await new Promise((r) => { tx.oncomplete = r; }); db.close();
    });
    await page.reload();
    await seeText(page, 'Home');
    await click(page, 'Settings', { exact: true });
    await upload(page, 'input[type=file][accept*=zip]', path.join(app.downloads, zip));
    await seeText(page, 'Restored 1 document(s), skipped');
    assert.equal((await docs(page)).length, count);
  }],
  ['a new install starts with one guide and no made-up files', async () => {
    const ctx = await app.browser.createBrowserContext();
    const p = await ctx.newPage();
    await p.goto(app.url);
    await p.waitForFunction(() => document.body.innerText.includes('Home'));
    assert.deepEqual((await docs(p)).map((d) => d.name), ['Quick guide.pdf']);
    await ctx.close();
  }],
]);
