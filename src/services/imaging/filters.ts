import type { ImageAdjustments, ScanFilter } from '../../types';

/** Pure pixel code: no DOM access, so it runs in the browser and in Node tests. */
export interface PixelImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export const NEUTRAL_ADJUSTMENTS: ImageAdjustments = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  highlights: 0,
  shadows: 0,
  saturation: 0,
  warmth: 0,
  sharpness: 0,
};

export const SCAN_FILTERS: ReadonlyArray<{ id: ScanFilter; label: string }> = [
  { id: 'original', label: 'Original Photo' },
  { id: 'auto', label: 'Auto Enhance' },
  { id: 'magic', label: 'Magic Color' },
  { id: 'noshadow', label: 'No Shadow' },
  { id: 'document', label: 'Sharp Doc' },
  { id: 'bw', label: 'Clean B&W' },
  { id: 'photocopy', label: 'Photocopy' },
  { id: 'grayscale', label: 'Smooth Grey' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'inksaver', label: 'Ink Saver' },
  { id: 'vivid', label: 'Vivid Color' },
  { id: 'warm', label: 'Warm Reader' },
  { id: 'cool', label: 'Cool Tone' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'invert', label: 'Invert' },
];

export function isNeutral(a?: ImageAdjustments): boolean {
  return !a || (Object.keys(NEUTRAL_ADJUSTMENTS) as Array<keyof ImageAdjustments>).every((k) => !a[k]);
}

const clamp = (v: number, lo = 0, hi = 255) => (v < lo ? lo : v > hi ? hi : v);
const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Estimate the paper colour across the page on a coarse grid and divide it out.
 * This removes shadows and colour casts, and because the grid is relative to the
 * image size, a small preview and the full-size export give the same result.
 */
export function flattenLighting(img: PixelImage): void {
  const { data, width: w, height: h } = img;
  const longest = Math.max(w, h);
  const gw = Math.max(2, Math.round((22 * w) / longest));
  const gh = Math.max(2, Math.round((22 * h) / longest));
  let grid: Float32Array = new Float32Array(gw * gh * 3);
  const hist = new Uint32Array(64);

  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.floor((gy * h) / gh);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * h) / gh));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.floor((gx * w) / gw);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * w) / gw));
      const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 900)));
      hist.fill(0);
      let n = 0;
      for (let y = y0; y < y1; y += step)
        for (let x = x0; x < x1; x += step) {
          const i = (y * w + x) * 4;
          hist[Math.min(63, luma(data[i], data[i + 1], data[i + 2]) >> 2)]++;
          n++;
        }
      let bin = 63;
      for (let acc = hist[63]; acc < n * 0.25 && bin > 0; ) acc += hist[--bin];
      let r = 0, g = 0, b = 0, c = 0;
      for (let y = y0; y < y1; y += step)
        for (let x = x0; x < x1; x += step) {
          const i = (y * w + x) * 4;
          if (luma(data[i], data[i + 1], data[i + 2]) >> 2 >= bin) {
            r += data[i]; g += data[i + 1]; b += data[i + 2]; c++;
          }
        }
      const o = (gy * gw + gx) * 3;
      c = c || 1;
      grid[o] = r / c; grid[o + 1] = g / c; grid[o + 2] = b / c;
    }
  }

  // Cells covered by ink or pictures borrow the paper colour of brighter neighbours.
  const cellLum = (g: Float32Array, i: number) => luma(g[i * 3], g[i * 3 + 1], g[i * 3 + 2]);
  const dilated = new Float32Array(grid.length);
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const self = y * gw + x;
      let best = self;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const i = ny * gw + nx;
          if (cellLum(grid, i) > cellLum(grid, best)) best = i;
        }
      const take = cellLum(grid, self) < cellLum(grid, best) * 0.72 ? best : self;
      for (let c = 0; c < 3; c++) dilated[self * 3 + c] = grid[take * 3 + c];
    }
  grid = dilated;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(grid.length);
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++)
        for (let c = 0; c < 3; c++) {
          let s = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
              s += grid[(ny * gw + nx) * 3 + c]; n++;
            }
          out[(y * gw + x) * 3 + c] = s / n;
        }
    grid = out;
  }
  let brightest = 0;
  for (let i = 0; i < gw * gh; i++) brightest = Math.max(brightest, cellLum(grid, i));
  const floor = Math.max(24, brightest * 0.3);

  const colIdx = new Int32Array(w), colT = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const f = clamp(((x + 0.5) * gw) / w - 0.5, 0, gw - 1);
    colIdx[x] = Math.min(gw - 2, Math.floor(f));
    colT[x] = f - colIdx[x];
  }
  for (let y = 0; y < h; y++) {
    const f = clamp(((y + 0.5) * gh) / h - 0.5, 0, gh - 1);
    const gy = Math.min(gh - 2, Math.floor(f));
    const ty = f - gy;
    for (let x = 0; x < w; x++) {
      const a = (gy * gw + colIdx[x]) * 3, d = a + gw * 3, tx = colT[x];
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = grid[a + c] * (1 - tx) + grid[a + 3 + c] * tx;
        const bot = grid[d + c] * (1 - tx) + grid[d + 3 + c] * tx;
        data[i + c] = (data[i + c] * 250) / Math.max(floor, top * (1 - ty) + bot * ty);
      }
    }
  }
}

function eachPixel(data: Uint8ClampedArray, fn: (r: number, g: number, b: number, i: number) => void) {
  for (let i = 0; i < data.length; i += 4) fn(data[i], data[i + 1], data[i + 2], i);
}

/** Levels: maps [black, white] to 0..255 and scales colour around its own luminance. */
function levels(data: Uint8ClampedArray, black: number, white: number, saturation: number, gamma = 1) {
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(clamp((v - black) / (white - black), 0, 1), gamma);
  eachPixel(data, (r, g, b, i) => {
    const R = lut[r], G = lut[g], B = lut[b], l = luma(R, G, B);
    data[i] = l + (R - l) * saturation;
    data[i + 1] = l + (G - l) * saturation;
    data[i + 2] = l + (B - l) * saturation;
  });
}

function toGrey(data: Uint8ClampedArray, curve: (l: number) => number) {
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = curve(v);
  eachPixel(data, (r, g, b, i) => {
    data[i] = data[i + 1] = data[i + 2] = lut[Math.round(luma(r, g, b))];
  });
}

function scaleChannels(data: Uint8ClampedArray, r: number, g: number, b: number, lift = 0) {
  eachPixel(data, (R, G, B, i) => {
    data[i] = R * r + lift; data[i + 1] = G * g + lift; data[i + 2] = B * b + lift;
  });
}

function tint(data: Uint8ClampedArray, dark: number[], light: number[], amount = 1) {
  eachPixel(data, (r, g, b, i) => {
    const t = luma(r, g, b) / 255;
    data[i] = r + (dark[0] + (light[0] - dark[0]) * t - r) * amount;
    data[i + 1] = g + (dark[1] + (light[1] - dark[1]) * t - g) * amount;
    data[i + 2] = b + (dark[2] + (light[2] - dark[2]) * t - b) * amount;
  });
}

/** Stretch the tonal range using the 0.5% and 99.5% points. */
function autoLevels(data: Uint8ClampedArray) {
  const hist = new Uint32Array(256);
  eachPixel(data, (r, g, b) => { hist[Math.round(luma(r, g, b))]++; });
  const cut = (data.length / 4) * 0.005;
  let lo = 0, hi = 255;
  for (let acc = hist[0]; acc < cut && lo < 254; ) acc += hist[++lo];
  for (let acc = hist[255]; acc < cut && hi > 1; ) acc += hist[--hi];
  if (hi - lo < 40) return; // flat image: stretching would only amplify noise
  levels(data, lo * 0.9, hi + (255 - hi) * 0.1, 1.12);
}

export function applyFilter(img: PixelImage, filter: ScanFilter): void {
  const { data } = img;
  switch (filter) {
    case 'original': return;
    case 'auto': return autoLevels(data);
    case 'magic': flattenLighting(img); return levels(data, 38, 238, 1.3, 1.08);
    case 'noshadow': return flattenLighting(img);
    case 'document':
      flattenLighting(img);
      return toGrey(data, (l) => 255 * smoothstep(55, 225, l));
    case 'bw':
      flattenLighting(img);
      // A narrow ramp rather than a hard cut keeps letter edges smooth when printed.
      return toGrey(data, (l) => 255 * smoothstep(150, 196, l));
    case 'photocopy': return toGrey(data, (l) => clamp((l - 128) * 1.75 + 150));
    case 'grayscale': return toGrey(data, (l) => l);
    case 'lighten': return levels(data, 0, 238, 1.05, 0.72);
    case 'inksaver':
      flattenLighting(img);
      return toGrey(data, (l) => (l > 205 ? 255 : 95 + l * 0.6));
    case 'vivid': return levels(data, 14, 243, 1.45);
    case 'warm': return scaleChannels(data, 1.06, 0.99, 0.86);
    case 'cool': return scaleChannels(data, 0.92, 1, 1.08);
    case 'sepia': return tint(data, [44, 26, 12], [255, 240, 212]);
    case 'vintage': levels(data, -26, 262, 0.72); return tint(data, [58, 40, 52], [255, 238, 200], 0.38);
    case 'blueprint': return tint(data, [255, 255, 255], [18, 62, 130]);
    case 'invert': return eachPixel(data, (r, g, b, i) => {
      data[i] = 255 - r; data[i + 1] = 255 - g; data[i + 2] = 255 - b;
    });
  }
}

/** All adjustment values run from -100 to 100; sharpness runs from 0 to 100. */
export function applyAdjustments(img: PixelImage, a: ImageAdjustments): void {
  if (isNeutral(a)) return;
  const { data } = img;
  const gain = Math.pow(2, a.exposure / 80);
  const c = clamp(a.contrast, -100, 100) * 1.1;
  const slope = (259 * (c + 255)) / (255 * (259 - c));
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    let x = v * gain + a.brightness * 0.9;
    x = clamp((x - 128) * slope + 128);
    const t = x / 255;
    x += (a.shadows / 100) * 220 * t * (1 - t) * (1 - t);
    x += (a.highlights / 100) * 220 * t * t * (1 - t);
    lut[v] = clamp(x);
  }
  const sat = 1 + a.saturation / 100;
  const warm = a.warmth * 0.32;
  eachPixel(data, (r, g, b, i) => {
    const R = lut[r] + warm, G = lut[g], B = lut[b] - warm, l = luma(R, G, B);
    data[i] = l + (R - l) * sat;
    data[i + 1] = l + (G - l) * sat;
    data[i + 2] = l + (B - l) * sat;
  });
  if (a.sharpness > 0) sharpen(img, (a.sharpness / 100) * 1.1);
}

/** Unsharp mask on luminance only, so it does not create colour fringes. Keeps three rows in memory. */
export function sharpen(img: PixelImage, amount: number): void {
  const { data, width: w, height: h } = img;
  if (w < 3 || h < 3) return;
  const readRow = (y: number, out: Float32Array): Float32Array => {
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) out[x] = luma(data[i], data[i + 1], data[i + 2]);
    return out;
  };
  let prev: Float32Array = readRow(0, new Float32Array(w));
  let cur: Float32Array = readRow(1, new Float32Array(w));
  let next: Float32Array = new Float32Array(w);
  for (let y = 1; y < h - 1; y++) {
    readRow(y + 1, next);
    for (let x = 1; x < w - 1; x++) {
      const blur =
        (prev[x - 1] + prev[x + 1] + next[x - 1] + next[x + 1] +
          2 * (prev[x] + next[x] + cur[x - 1] + cur[x + 1]) + 4 * cur[x]) / 16;
      const d = (cur[x] - blur) * amount * 2;
      const i = (y * w + x) * 4;
      data[i] += d; data[i + 1] += d; data[i + 2] += d;
    }
    const spare = prev;
    prev = cur; cur = next; next = spare;
  }
}

export function processPixels(img: PixelImage, filter: ScanFilter, adjust?: ImageAdjustments): void {
  applyFilter(img, filter);
  if (adjust) applyAdjustments(img, adjust);
}
