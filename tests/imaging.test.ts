import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAdjustments, applyFilter, NEUTRAL_ADJUSTMENTS, SCAN_FILTERS, type PixelImage } from '../src/services/imaging/filters';
import { detectPaperQuad } from '../src/services/imaging/detect';
import { FULL_QUAD, unitToQuad, warpQuad } from '../src/services/imaging/geometry';
import { parseJpeg } from '../src/services/imaging/jpeg';

function image(w: number, h: number, fn: (x: number, y: number) => number[]): PixelImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...fn(x, y), 255], (y * w + x) * 4);
  return { data, width: w, height: h };
}
const px = (i: PixelImage, x: number, y: number) => [...i.data.slice((y * i.width + x) * 4, (y * i.width + x) * 4 + 3)];
/** Page lit from the left, fading into shadow, with a text stroke every 20 px. */
const shaded = (w = 400, h = 300) => image(w, h, (x, y) => {
  const light = 1 - (0.6 * x) / w;
  const v = (y % 20 < 3 && x % 9 < 5 ? 40 : 235) * light;
  return [v, v * 0.97, v * 0.88];
});

test('original leaves pixels untouched and every other filter changes them', () => {
  for (const { id } of SCAN_FILTERS) {
    const a = shaded(), before = a.data.slice();
    applyFilter(a, id);
    const same = a.data.every((v, i) => v === before[i]);
    assert.equal(same, id === 'original', id);
    for (let i = 3; i < a.data.length; i += 4) assert.equal(a.data[i], 255, `${id} alpha`);
  }
});

test('No Shadow evens out lighting and removes the paper tint', () => {
  const a = shaded();
  applyFilter(a, 'noshadow');
  const left = px(a, 20, 150), right = px(a, 380, 150);
  assert.ok(Math.abs(left[0] - right[0]) < 14, `${left} vs ${right}`);
  assert.ok(right[0] - right[2] < 8, `tint left: ${right}`);
});

test('Clean B&W keeps text dark and paper white even in shadow', () => {
  const a = shaded();
  applyFilter(a, 'bw');
  for (const x of [18, 198, 378]) {
    assert.ok(px(a, x + 2, 161)[0] < 40, `ink at ${x}: ${px(a, x + 2, 161)}`);
    assert.ok(px(a, x + 2, 170)[0] > 235, `paper at ${x}: ${px(a, x + 2, 170)}`);
  }
});

test('preview and full-size export of a filter agree', () => {
  const mean = (i: PixelImage) => i.data.reduce((s, v) => s + v, 0) / i.data.length;
  const scene = (s: number) => image(200 * s, 150 * s, (x, y) => {
    const v = (Math.floor(y / s) % 20 < 6 ? 60 : 225) * (1 - (0.5 * x) / (200 * s));
    return [v, v, v];
  });
  for (const { id } of SCAN_FILTERS) {
    const small = scene(1), large = scene(4);
    applyFilter(small, id); applyFilter(large, id);
    assert.ok(Math.abs(mean(small) - mean(large)) < 4, `${id}: ${mean(small)} vs ${mean(large)}`);
  }
});

test('adjustments move the image in the expected direction', () => {
  const run = (patch: object, rgb: number[]) => {
    const a = image(8, 8, () => rgb);
    applyAdjustments(a, { ...NEUTRAL_ADJUSTMENTS, ...patch });
    return px(a, 4, 4);
  };
  assert.deepEqual(run({}, [100, 120, 140]), [100, 120, 140]);
  assert.ok(run({ brightness: 40 }, [100, 100, 100])[0] > 120);
  assert.ok(run({ brightness: -40 }, [100, 100, 100])[0] < 80);
  assert.ok(run({ contrast: 50 }, [200, 200, 200])[0] > 215);
  assert.ok(run({ contrast: 50 }, [50, 50, 50])[0] < 35);
  assert.ok(run({ exposure: 50 }, [80, 80, 80])[0] > 110);
  assert.ok(run({ shadows: 60 }, [60, 60, 60])[0] > run({ shadows: 60 }, [230, 230, 230])[0] - 230 + 70);
  assert.ok(run({ highlights: -60 }, [220, 220, 220])[0] < 210);
  const grey = run({ saturation: -100 }, [200, 100, 50]);
  assert.ok(Math.max(...grey) - Math.min(...grey) <= 1);
  const warm = run({ warmth: 50 }, [120, 120, 120]);
  assert.ok(warm[0] > 130 && warm[2] < 110);
});

test('tone curve never inverts, at any slider extreme', () => {
  for (const key of ['brightness', 'contrast', 'exposure', 'shadows', 'highlights'] as const)
    for (const v of [-100, 100]) {
      const ramp = image(256, 1, (x) => [x, x, x]);
      applyAdjustments(ramp, { ...NEUTRAL_ADJUSTMENTS, [key]: v });
      for (let x = 1; x < 256; x++) assert.ok(px(ramp, x, 0)[0] >= px(ramp, x - 1, 0)[0], `${key} ${v} at ${x}`);
    }
});

test('sharpness raises edge contrast', () => {
  const a = image(20, 20, (x) => (x < 10 ? [90, 90, 90] : [160, 160, 160]));
  applyAdjustments(a, { ...NEUTRAL_ADJUSTMENTS, sharpness: 100 });
  assert.ok(px(a, 10, 10)[0] - px(a, 9, 10)[0] > 90);
  assert.equal(px(a, 3, 10)[0], 90);
});

const inside = (q: typeof FULL_QUAD, x: number, y: number) => {
  const p = [q.tl, q.tr, q.br, q.bl];
  return p.every((a, i) => { const b = p[(i + 1) % 4]; return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0; });
};
const tilted = { tl: { x: 0.2, y: 0.12 }, tr: { x: 0.85, y: 0.18 }, br: { x: 0.9, y: 0.88 }, bl: { x: 0.12, y: 0.82 } };

test('finds the corners of a tilted page', () => {
  const a = image(180, 240, (x, y) =>
    inside(tilted, x / 180, y / 240) ? (y % 14 < 2 ? [90, 90, 90] : [225, 225, 220]) : [60, 50, 45]);
  const q = detectPaperQuad(a);
  assert.ok(q);
  for (const k of ['tl', 'tr', 'br', 'bl'] as const) {
    assert.ok(Math.hypot(q[k].x - tilted[k].x, q[k].y - tilted[k].y) < 0.04, `${k} ${JSON.stringify(q[k])}`);
  }
});

test('finds a shaded grey page on a paler desk', () => {
  const q = detectPaperQuad(image(180, 240, (x, y) => {
    const v = inside(tilted, x / 180, y / 240) ? (y % 14 < 2 ? 80 : 168) : 200;
    return [v, v, v];
  }));
  assert.ok(q);
  for (const k of ['tl', 'tr', 'br', 'bl'] as const)
    assert.ok(Math.hypot(q[k].x - tilted[k].x, q[k].y - tilted[k].y) < 0.04, `${k} ${JSON.stringify(q[k])}`);
});

test('picks the lit page of an open notebook, not both', () => {
  const q = detectPaperQuad(image(180, 240, (x, y) =>
    y < 45 || y > 205 || x > 160 ? [70, 55, 50] : x < 45 ? [120, 120, 122] : [205, 205, 208]));
  assert.ok(q);
  assert.ok(Math.abs(q.tl.x - 0.25) < 0.03 && Math.abs(q.bl.x - 0.25) < 0.03, JSON.stringify(q));
});

test('does not crop a page to its printed margin lines', () => {
  assert.equal(detectPaperQuad(image(180, 240, (x, y) =>
    Math.abs(x - 25) < 1.5 || Math.abs(y - 30) < 1.5 || Math.abs(x - 165) < 1.5 || Math.abs(y - 215) < 1.5
      ? [200, 60, 60] : [225, 225, 222])), null);
});

test('keeps the whole photo when there is no clear page', () => {
  assert.equal(detectPaperQuad(image(200, 200, () => [200, 200, 200])), null);
  assert.equal(detectPaperQuad(image(200, 200, (x, y) => ((x * 7 + y * 13) % 5 < 2 ? [20, 20, 20] : [240, 240, 240]))), null);
});

test('unwarp is exact at the corners and the identity for a full crop', () => {
  const m = unitToQuad(tilted);
  const at = (u: number, v: number) => { const z = m[6] * u + m[7] * v + 1; return [(m[0] * u + m[1] * v + m[2]) / z, (m[3] * u + m[4] * v + m[5]) / z]; };
  for (const [u, v, k] of [[0, 0, 'tl'], [1, 0, 'tr'], [1, 1, 'br'], [0, 1, 'bl']] as const) {
    assert.ok(Math.abs(at(u, v)[0] - tilted[k].x) < 1e-9 && Math.abs(at(u, v)[1] - tilted[k].y) < 1e-9);
  }
  const src = image(16, 12, (x, y) => [x * 15, y * 20, 7]);
  const out = warpQuad(src, FULL_QUAD, 16, 12);
  for (let i = 0; i < src.data.length; i++) assert.ok(Math.abs(out.data[i] - src.data[i]) <= 1);
});

test('JPEG cleaning strips EXIF, reads orientation and drops trailing data', () => {
  const seg = (m: number, body: number[]) => [0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const jpg = new Uint8Array([
    0xff, 0xd8, ...seg(0xe1, exif), ...seg(0xc0, [8, 0, 10, 0, 20, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...seg(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]), 1, 2, 0xff, 0, 0xff, 0xd0, 3, 0xff, 0xd9, 9, 9, 9,
  ]);
  const info = parseJpeg(jpg);
  assert.ok(info);
  assert.deepEqual([info.width, info.height, info.components, info.orientation], [20, 10, 3, 6]);
  assert.ok(!Buffer.from(info.clean).includes('Exif'));
  assert.deepEqual([...info.clean.slice(-2)], [0xff, 0xd9]);
  assert.deepEqual(parseJpeg(jpg.slice(0, -3))?.clean, info.clean, 'a file ending exactly at its end marker');
  assert.equal(parseJpeg(new Uint8Array([1, 2, 3, 4])), null);
  assert.equal(parseJpeg(jpg.slice(0, 40)), null);
});
