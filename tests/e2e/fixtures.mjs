// Draws the test photos and documents once, so the suites can share them.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import puppeteer from 'puppeteer-core';
import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import { out } from './lib.mjs';

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage();
const draw = (kind, w, h, q) => page.evaluate((kind, w, h, q) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const sheet = (sw, sh) => {
    x.fillStyle = '#fbfaf6'; x.fillRect(0, 0, sw, sh); x.fillStyle = '#16181d';
    x.font = `bold ${sw / 18}px Arial`; x.fillText('QUARTERLY REPORT', sw * 0.08, sh * 0.09);
    x.font = `${sw / 46}px Arial`;
    for (let i = 0; i < 26; i++) x.fillText(`Line ${i + 1}: the quick brown fox jumps over the lazy dog`, sw * 0.08, sh * (0.14 + i * 0.026));
    for (let i = 0; i < 60; i++) x.fillRect(sw * 0.08 + i * 6, sh * 0.86, 3, sh * 0.05); // 3 px line pairs
  };
  if (kind === 'page') sheet(w, h);
  if (kind === 'desk') {
    x.fillStyle = '#4a3a2c'; x.fillRect(0, 0, w, h);
    x.save(); x.translate(w * 0.16, h * 0.1); x.rotate(0.06); sheet(w * 0.7, h * 0.76); x.restore();
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.5)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }
  if (kind === 'card') {
    x.fillStyle = '#2f2f33'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#e8eefc'; x.fillRect(w * 0.12, h * 0.2, w * 0.76, h * 0.6);
    x.fillStyle = '#123'; x.font = `bold ${w / 20}px Arial`; x.fillText('IDENTITY', w * 0.2, h * 0.4);
  }
  return c.toDataURL('image/jpeg', q).split(',')[1];
}, kind, w, h, q);
const save = (n, b) => fs.writeFileSync(path.join(out, n), b);
const jpg = async (n, ...a) => { const b = Buffer.from(await draw(...a), 'base64'); save(n, b); return b; };

const photo = await jpg('photo.jpg', 'page', 3000, 4000, 0.93);
await jpg('desk.jpg', 'desk', 2400, 3200, 0.92);
await jpg('front.jpg', 'card', 1600, 1200, 0.92);
await jpg('back.jpg', 'card', 1600, 1200, 0.9);
await jpg('ocr.jpg', 'page', 1600, 2100, 0.92);
// The same landscape photo stored with "turn 90 degrees" in its EXIF, as phones do.
const wide = Buffer.from(await draw('page', 2000, 1500, 0.92), 'base64');
const exif = Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
save('exif.jpg', Buffer.concat([wide.subarray(0, 2), exif, wide.subarray(2)]));
await browser.close();

const text = await PDFDocument.create();
const font = await text.embedFont(StandardFonts.Helvetica);
for (let i = 1; i <= 4; i++) {
  const p = text.addPage([595, 842]);
  p.drawText(`This is page number ${i} of the sample`, { x: 60, y: 760, size: 18, font });
  p.drawText('invoice total 42', { x: 60, y: 700, size: 12, font });
}
save('sample.pdf', await text.save());
const turned = await PDFDocument.create();
const tf = await turned.embedFont(StandardFonts.Helvetica);
const tp = turned.addPage([842, 595]); tp.setRotation(degrees(90)); tp.drawText('turned page', { x: 60, y: 60, size: 18, font: tf });
save('turned.pdf', await turned.save());
const mixed = await PDFDocument.create();
const mf = await mixed.embedFont(StandardFonts.Helvetica);
const mp = mixed.addPage([595, 842]);
mp.drawImage(await mixed.embedJpg(photo), { x: 40, y: 40, width: 480, height: 640 });
mp.drawText('Selectable caption', { x: 60, y: 780, size: 20, font: mf });
save('mixed.pdf', await mixed.save());
const form = await PDFDocument.create();
const fp = form.addPage([595, 842]); const tfield = form.getForm().createTextField('name'); tfield.setText('Filled answer'); tfield.addToPage(fp, { x: 60, y: 700, width: 200, height: 24, borderColor: rgb(0, 0, 0) });
save('form.pdf', await form.save());
save('broken.pdf', Buffer.from('this is not a pdf at all'));

const z = new JSZip();
z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
const para = (t, b) => `<w:p><w:r>${b ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
z.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${para('Bold opening', true)}${para('नमस्ते दुनिया hello')}<w:tbl><w:tr><w:tc>${para('Cell A')}</w:tc><w:tc>${para('Cell B')}</w:tc></w:tr></w:tbl>${Array.from({ length: 80 }, (_, i) => para(`Paragraph ${i + 1} with enough words to be a real sentence in a letter.`)).join('')}</w:body></w:document>`);
save('letter.docx', await z.generateAsync({ type: 'nodebuffer' }));
console.log('fixtures in', out, fs.readdirSync(out).length);
