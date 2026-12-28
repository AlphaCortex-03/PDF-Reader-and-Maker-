// Gives the page a phone's status and navigation bar heights and checks that nothing tappable sits under them.
import assert from 'node:assert/strict';
import path from 'node:path';
import { click, docs, out, seeText, start, suite, upload } from './lib.mjs';

const TOP = 48, BOTTOM = 40;
const app = await start({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await app.open(async (p) => {
  await p.evaluateOnNewDocument((t, b) => {
    const set = () => {
      document.documentElement?.style.setProperty('--sat-px', `${t}px`);
      document.documentElement?.style.setProperty('--sab-px', `${b}px`);
    };
    document.addEventListener('DOMContentLoaded', set);
  }, TOP, BOTTOM);
});

/** Buttons, fields and headings that are on top at their own centre, yet reach into a system bar. */
const covered = (scrolled = false) => page.evaluate((top, bottom, scrolled) => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`page is ${document.documentElement.scrollWidth}px wide`);
  for (const e of document.querySelectorAll('button,input:not(.hidden),select,textarea,h1,h2,header b,[role=status]')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(e === hit || e.contains(hit))) continue;
    // Page content may scroll behind the bars; fixed controls may not.
    let fixed = false;
    for (let n = e; n; n = n.parentElement) if (getComputedStyle(n).position === 'fixed') fixed = true;
    if (scrolled && !fixed) continue;
    if (r.top < top && r.bottom > 0) bad.push(`${(e.innerText || e.ariaLabel || e.tagName).slice(0, 30)} top ${Math.round(r.top)}`);
    if (fixed && r.bottom > innerHeight - bottom && !e.closest('.overflow-y-auto,.overflow-auto')) bad.push(`${(e.innerText || e.ariaLabel || e.tagName).slice(0, 30)} bottom ${Math.round(r.bottom)}`);
  }
  return bad;
}, TOP, BOTTOM, scrolled);
const fits = async (name, scrolled) => {
  await new Promise((r) => setTimeout(r, 450));
  await page.screenshot({ path: path.join(out, `fit_${part}_${name}.png`) });
  assert.deepEqual(await covered(scrolled), [], name);
};

const sizes = [[412, 892], [351, 800], [320, 640]];
// Parts run side by side: tabs, tools1, tools2, flows.
const part = process.argv[2] || 'tabs';
const checks = [
  ...sizes.map(([width, height]) => [`all four tabs fit ${width}x${height}`, async () => {
    await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    for (const tab of ['Files', 'Tools', 'Settings', 'Home']) {
      await click(page, tab, { exact: true });
      await page.evaluate(() => scrollTo(0, 0));
      await fits(`${tab}_${width}`);
    }
    await page.evaluate(() => scrollTo(0, 300));
    await fits(`scrolled_${width}`, true);
    assert.equal(await page.$eval('[data-status-shade]', (e) => e.getBoundingClientRect().height), TOP);
    await page.evaluate(() => scrollTo(0, 0));
  }]),
  ['every tool window fits the smallest phone', async () => {
    await page.setViewport({ width: 320, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await click(page, 'Tools', { exact: true });
    const names = await page.$$eval('main button b', (b) => b.map((x) => x.innerText));
    assert.equal(names.length, 26);
    const rest = names.filter((x) => x !== 'Image to PDF');
    for (const n of part === 'tools1' ? rest.slice(0, 12) : rest.slice(12)) {
      await page.evaluate((n) => [...document.querySelectorAll('main button')].find((b) => b.querySelector('b')?.innerText === n).click(), n);
      await page.waitForSelector('[role=dialog]');
      await fits('tool', true);
      await click(page, 'Close', { exact: true });
      await page.waitForFunction(() => !document.querySelector('[role=dialog]'));
    }
  }],
  ['create sheet, scanner and photo editor', async () => {
    await page.setViewport({ width: 351, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await click(page, 'Create', { exact: true });
    await fits('create');
    await click(page, 'Scan with camera');
    await page.waitForSelector('[aria-label="Take photo"]');
    await fits('camera');
    await click(page, 'Back', { exact: true });
    await click(page, 'Create', { exact: true });
    await click(page, 'Image to PDF');
    await upload(page, 'input[type=file][multiple][accept="image/*"]', path.join(out, 'exif.jpg'));
    await seeText(page, '1 / 1');
    await fits('review');
    await click(page, 'Adjust', { exact: true });
    await fits('adjust');
    await click(page, 'Borders', { exact: true });
    await fits('borders');
    await click(page, 'Apply borders');
    await click(page, 'Done editing');
    await fits('save');
    await click(page, 'Save PDF', { exact: true });
    await seeText(page, 'Saved Scan_');
    await fits('toast');
  }],
  ['reader and its bookmarks drawer', async () => {
    assert.equal((await docs(page)).length, 2);
    await page.$$eval('main div[role=button]', (r) => r.find((e) => e.innerText.includes('Quick guide')).click());
    await page.waitForFunction(() => document.querySelector('[data-page="1"] canvas')?.width > 100);
    await fits('reader');
    await click(page, 'Bookmarks and view options');
    await fits('drawer');
  }],
];
const group = (t) => (t.startsWith('all four') ? 'tabs' : t.startsWith('every tool') ? 'tools' : 'flows');
await suite(`phonefit-${part}`, app, checks.filter(([t]) => part.startsWith(group(t))));
