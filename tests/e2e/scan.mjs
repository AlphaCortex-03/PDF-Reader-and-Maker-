import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, docs, fill, out, pdfImages, pdfInfo, seeText, start, suite, upload } from './lib.mjs';

const app = await start({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await app.open();
const f = (n) => path.join(out, n);
const gallery = 'input[type=file][multiple][accept="image/*"]';
const begin = async (...files) => {
  await click(page, 'Create', { exact: true });
  await click(page, 'Image to PDF');
  await upload(page, gallery, ...files);
  await seeText(page, `${files.length} / ${files.length}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const save = async (name) => {
  await click(page, 'Done editing');
  await page.waitForSelector('input[type=text]');
  await page.$$eval('input[type=text]', (els, v) => {
    const el = els[els.length - 1];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, name);
  await click(page, 'Save PDF', { exact: true });
  await seeText(page, `Saved ${name}`);
  await seeText(page, 'Files');
  return (await docs(page)).find((d) => d.name === name);
};

await suite('scan', app, [
  ['an unedited photo goes in at full resolution without re-encoding', async () => {
    await begin(f('photo.jpg'));
    await click(page, 'Done editing');
    await click(page, 'Original Full photo');
    await click(page, 'Back', { exact: true });
    const d = await save('lossless.pdf');
    const [img] = await pdfImages(d.bytes);
    assert.deepEqual([img.width, img.height], [3000, 4000]);
    const src = fs.readFileSync(f('photo.jpg'));
    const tail = 100000;
    assert.ok(Buffer.from(img.data).subarray(-tail).equals(src.subarray(-tail)), 'image data differs from the photo');
  }],
  ['High is the default and gives 300 DPI on A4', async () => {
    await begin(f('photo.jpg'));
    const d = await save('high.pdf');
    const [img] = await pdfImages(d.bytes);
    assert.equal(Math.max(img.width, img.height), 3508);
    const [p] = await pdfInfo(d.bytes);
    assert.deepEqual([p.w, p.h], [595, 842]);
  }],
  ['a photo with a rotation flag is upright', async () => {
    await begin(f('exif.jpg'));
    const d = await save('exif.pdf');
    fs.writeFileSync(f('exif_out.pdf'), d.bytes);
    const [img] = await pdfImages(d.bytes);
    assert.deepEqual([img.width, img.height], [2000, 1500]);
    assert.ok(!Buffer.from(img.data).subarray(0, 200).includes('Exif'));
    const [p] = await pdfInfo(d.bytes);
    assert.ok(p.h > p.w, 'page should be portrait');
  }],
  ['filters and adjustments change the saved PDF', async () => {
    await begin(f('desk.jpg'));
    const before = await page.$eval('img[alt="Page 1"]', (i) => i.src);
    await click(page, 'Clean B&W');
    await click(page, 'Adjust');
    await fill(page, 'input[aria-label=Brightness]', 30);
    await fill(page, 'input[aria-label=Contrast]', 25);
    await page.waitForFunction((n) => document.querySelector('img[alt="Page 1"]').src !== n, {}, before);
    await new Promise((r) => setTimeout(r, 600));
    await page.screenshot({ path: f('shot_adjust.png') });
    const d = await save('bw.pdf');
    const [img] = await pdfImages(d.bytes);
    fs.writeFileSync(f('bw_out.jpg'), img.data);
    assert.equal(Math.max(img.width, img.height), 3200);
  }],
  ['auto detect finds the page and crop is applied at full size', async () => {
    await begin(f('desk.jpg'));
    await click(page, 'Borders', { exact: true });
    await click(page, 'Detect border');
    await seeText(page, 'Page edges found');
    await new Promise((r) => setTimeout(r, 300));
    await page.screenshot({ path: f('shot_crop.png') });
    await click(page, 'Apply borders');
    await click(page, 'Magic Color');
    const d = await save('crop.pdf');
    const [img] = await pdfImages(d.bytes);
    fs.writeFileSync(f('crop_out.jpg'), img.data);
    assert.ok(img.width > 1550 && img.width < 1800, `width ${img.width}`);
    assert.ok(img.height > 2300 && img.height < 2560, `height ${img.height}`);
  }],
  ['apply to all, reorder and remove with several pages', async () => {
    await begin(f('desk.jpg'), f('front.jpg'), f('back.jpg'));
    await click(page, 'Sepia');
    await click(page, 'Apply to all pages');
    await seeText(page, 'Applied to 3 page(s)');
    await wait(1500);
    await page.screenshot({ path: f('shot_review.png') });
    await click(page, 'Done editing');
    await click(page, 'Page 3', { exact: true });
    await click(page, 'Move left');
    await click(page, 'Remove');
    await seeText(page, '2 page(s)');
    await wait(300);
    await page.screenshot({ path: f('shot_save.png') });
    await click(page, 'Back', { exact: true });
    const d = await save('several.pdf');
    assert.equal(d.pages, 2);
  }],
  ['ID card: two sides on one 300 DPI sheet', async () => {
    await click(page, 'Create', { exact: true });
    await click(page, 'Scan with camera');
    await click(page, 'More options');
    await click(page, 'ID card');
    await page.waitForFunction(() => document.body.innerText.includes('Front of the card'));
    await upload(page, gallery, f('front.jpg'), f('back.jpg'));
    await seeText(page, '1 / 1');
    const d = await save('idcard.pdf');
    const [img] = await pdfImages(d.bytes);
    fs.writeFileSync(f('id_out.jpg'), img.data);
    assert.equal(d.pages, 1);
    assert.deepEqual([img.width, img.height], [2480, 3508]);
  }],
  ['live camera captures a real frame', async () => {
    await click(page, 'Create', { exact: true });
    await click(page, 'Scan with camera');
    await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
    await click(page, 'Take photo');
    await page.waitForSelector('[aria-label="Review 1 page(s)"]');
    await page.screenshot({ path: f('shot_camera.png') });
    await click(page, 'Next', { exact: true });
    const d = await save('camera.pdf');
    const [img] = await pdfImages(d.bytes);
    assert.ok(img.width * img.height > 300000, `${img.width}x${img.height}`);
  }],
  ['a file that is not a photo is reported', async () => {
    await click(page, 'Create', { exact: true });
    await click(page, 'Image to PDF');
    await upload(page, gallery, f('broken.pdf'));
    await seeText(page, 'could not be read as photos');
    await click(page, 'Back', { exact: true });
  }],
]);
