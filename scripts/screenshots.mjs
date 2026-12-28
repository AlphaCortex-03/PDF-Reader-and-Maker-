// Takes the README screenshots from the built app: npm run build, then node scripts/screenshots.mjs
import path from 'node:path';
import { click, root, start, upload } from '../tests/e2e/lib.mjs';

const app = await start();
const page = await app.open();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { await wait(900); await page.screenshot({ path: path.join(root, 'docs', 'screenshots', `${name}.jpg`), type: 'jpeg', quality: 82 }); };
const sample = (n) => path.join(root, 'tests', 'e2e', 'samples', n);
const tool = async (name) => {
  await click(page, 'Tools', { exact: true });
  await page.evaluate((n) => [...document.querySelectorAll('main button')].find((b) => b.querySelector('b')?.innerText === n).click(), name);
  await page.waitForSelector('[role=dialog]');
};

await tool('Open file');
await upload(page, '[role=dialog] input[type=file]', sample('budget.xlsx'), sample('notes.md'));
await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Open file').click());
await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 20000 });
await wait(6000); // let the message at the top go away
await shot('tools');
await click(page, 'Home', { exact: true });
await shot('home');
await click(page, 'Files', { exact: true });
await shot('files');
await tool('Watermark');
await shot('watermark');
await click(page, 'Close', { exact: true });
await click(page, 'Files', { exact: true });
await page.$$eval('main div[role=button]', (r) => r.find((e) => e.innerText.includes('notes.pdf')).click());
await page.waitForFunction(() => document.querySelector('[data-page="1"] canvas')?.width > 100, { timeout: 15000 });
await shot('reader');
await app.stop();
