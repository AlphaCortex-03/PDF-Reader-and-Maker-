import type { CropQuad } from '../../types';
import type { PixelImage } from './filters';
import { isConvexQuad } from './geometry';

/**
 * Finds a sheet of paper by its four straight edges.
 *
 * 1. Paper is light and nearly colourless, so work on "lightness minus colour". A pink towel or a wooden
 *    desk then looks darker than paper even when it is just as bright.
 * 2. Wipe out writing and ruled lines, which are thin and dark, leaving the outline of the sheet.
 * 3. Let every remaining edge pixel vote for the straight line it lies on (Hough transform).
 * 4. Try the strongest lines as the four sides and keep the shape whose sides really are edges,
 *    preferably lighter on the inside.
 */

/** Long side the picture is shrunk to first. Larger is slower and no more reliable. */
export const DETECT_PX = 256;

type Line = { nx: number; ny: number; d: number; votes: number; border: boolean };
type Pt = { x: number; y: number };

/** Running maximum (sign 1) or minimum (sign -1) along rows and then columns. */
function spread(src: Float32Array, w: number, h: number, r: number, sign: 1 | -1): Float32Array {
  const mid = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = -Infinity;
      for (let k = Math.max(0, x - r), e = Math.min(w - 1, x + r); k <= e; k++) m = Math.max(m, sign * src[y * w + k]);
      mid[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = -Infinity;
      for (let k = Math.max(0, y - r), e = Math.min(h - 1, y + r); k <= e; k++) m = Math.max(m, mid[k * w + x]);
      out[y * w + x] = sign * m;
    }
  return out;
}

function blur(src: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(src.length);
  const c = (v: number, hi: number) => (v < 0 ? 0 : v > hi ? hi : v);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          s += src[c(y + dy, h - 1) * w + c(x + dx, w - 1)] * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
      out[y * w + x] = s / 16;
    }
  return out;
}

const cross = (a: Line, b: Line): Pt | null => {
  const det = a.nx * b.ny - a.ny * b.nx;
  if (Math.abs(det) < 0.2) return null;
  return { x: (a.d * b.ny - b.d * a.ny) / det, y: (a.nx * b.d - b.nx * a.d) / det };
};

const ANGLES = 120;
const COS = Float32Array.from({ length: ANGLES }, (_, i) => Math.cos((i * Math.PI) / ANGLES));
const SIN = Float32Array.from({ length: ANGLES }, (_, i) => Math.sin((i * Math.PI) / ANGLES));

/** Returns null when there is no convincing sheet, so the caller keeps the whole photo. */
export function detectPaperQuad(img: PixelImage): CropQuad | null {
  const { data, width: w, height: h } = img;
  const n = w * h;
  const paper = new Float32Array(n);
  for (let i = 0, p = 0; p < n; p++, i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    paper[p] = 0.299 * r + 0.587 * g + 0.114 * b - 0.6 * (Math.max(r, g, b) - Math.min(r, g, b));
  }
  const rad = Math.max(2, Math.round(Math.max(w, h) / 64));
  const f = blur(spread(spread(blur(paper, w, h), w, h, rad, 1), w, h, rad, -1), w, h);

  // Edges, thinned to the steepest pixel across each one.
  const gx = new Float32Array(n), gy = new Float32Array(n), mag = new Float32Array(n);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      gx[p] = (f[p + 1 - w] + 2 * f[p + 1] + f[p + 1 + w] - f[p - 1 - w] - 2 * f[p - 1] - f[p - 1 + w]) / 8;
      gy[p] = (f[p + w - 1] + 2 * f[p + w] + f[p + w + 1] - f[p - w - 1] - 2 * f[p - w] - f[p - w + 1]) / 8;
      mag[p] = Math.hypot(gx[p], gy[p]);
    }
  const maxD = Math.ceil(Math.hypot(w, h));
  const bins = 2 * maxD + 1;
  const acc = new Float32Array(ANGLES * bins);
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const p = y * w + x, m = mag[p];
      if (m < 1.5) continue;
      const o = Math.abs(gx[p]) > Math.abs(gy[p]) ? 1 : w;
      if (m < mag[p - o] || m < mag[p + o]) continue;
      const mid = Math.round((Math.atan2(gy[p], gx[p]) / Math.PI) * ANGLES);
      const weight = Math.min(4, Math.sqrt(m));
      for (let k = mid - 5; k <= mid + 5; k++) {
        const a = ((k % ANGLES) + ANGLES) % ANGLES;
        acc[a * bins + Math.round(x * COS[a] + y * SIN[a]) + maxD] += weight;
      }
    }

  // The strongest upright and level lines. The picture's own borders stand in for sides that are cut off.
  const pick = (upright: boolean): Line[] => {
    const found: Line[] = [];
    const cand: Array<[number, number, number]> = [];
    const least = (upright ? h : w) * 0.18;
    for (let a = 0; a < ANGLES; a++) {
      if (Math.abs(COS[a]) > Math.SQRT1_2 !== upright) continue;
      for (let d = 1; d < bins - 1; d++) {
        const v = acc[a * bins + d] + 0.5 * (acc[a * bins + d - 1] + acc[a * bins + d + 1]);
        if (v > least) cand.push([v, a, d - maxD]);
      }
    }
    cand.sort((p, q) => q[0] - p[0]);
    for (const [votes, a, d] of cand) {
      const nx = COS[a], ny = SIN[a];
      // Same line as one already kept? Compare where they cross the two far edges of the picture.
      const at = (l: { nx: number; ny: number; d: number }, t: number) =>
        upright ? (l.d - l.ny * t) / l.nx : (l.d - l.nx * t) / l.ny;
      const far = upright ? h : w;
      if (found.some((l) => Math.abs(at(l, 0) - at({ nx, ny, d }, 0)) + Math.abs(at(l, far) - at({ nx, ny, d }, far)) < 9)) continue;
      found.push({ nx, ny, d, votes, border: false });
      if (found.length >= 11) break;
    }
    const edge = (d: number): Line => (upright ? { nx: 1, ny: 0, d, votes: 0, border: true } : { nx: 0, ny: 1, d, votes: 0, border: true });
    return [...found, edge(0), edge((upright ? w : h) - 1)];
  };
  const upright = pick(true), level = pick(false);

  const away = rad * 2;
  /** How much of the side a→b is an edge. sign 1: lighter on the right-hand (inner) side, -1: darker. */
  const support = (a: Pt, b: Pt, sign: number): { hit: number; strength: number } => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(8, Math.round(len / 2));
    const ix = -(b.y - a.y) / len, iy = (b.x - a.x) / len;
    let hit = 0, strength = 0, total = 0;
    for (let s = 1; s < steps; s++) {
      const x = a.x + ((b.x - a.x) * s) / steps, y = a.y + ((b.y - a.y) * s) / steps;
      total++;
      let best = 0;
      for (let k = -2; k <= 2; k++) {
        const qx = Math.round(x + ix * k), qy = Math.round(y + iy * k);
        if (qx < 1 || qy < 1 || qx >= w - 1 || qy >= h - 1) continue;
        const p = qy * w + qx;
        const along = sign * (gx[p] * ix + gy[p] * iy);
        if (along > 0.8 * mag[p]) best = Math.max(best, along);
      }
      // A printed or folded line has the same paper on both sides. A real edge does not.
      const inX = Math.round(x + ix * away), inY = Math.round(y + iy * away);
      const outX = Math.round(x - ix * away), outY = Math.round(y - iy * away);
      const inFrame = inX >= 0 && inY >= 0 && inX < w && inY < h && outX >= 0 && outY >= 0 && outX < w && outY < h;
      if (inFrame && sign * (f[inY * w + inX] - f[outY * w + outX]) < 5) continue;
      if (best > 1.1) hit++;
      strength += Math.min(best, 14);
    }
    return { hit: hit / total, strength: strength / total / 14 };
  };

  let best: Pt[] | null = null, bestScore = 0;
  for (let l = 0; l < upright.length; l++)
    for (let r = 0; r < upright.length; r++) {
      if (l === r) continue;
      for (let t = 0; t < level.length; t++) {
        const tl = cross(upright[l], level[t]), tr = cross(upright[r], level[t]);
        if (!tl || !tr || tr.x - tl.x < w * 0.2) continue;
        for (let b = 0; b < level.length; b++) {
          if (b === t) continue;
          const br = cross(upright[r], level[b]), bl = cross(upright[l], level[b]);
          if (!br || !bl || bl.y - tl.y < h * 0.2 || br.y - tr.y < h * 0.2 || br.x - bl.x < w * 0.2) continue;
          const pts = [tl, tr, br, bl];
          const slack = 0.03;
          if (pts.some((p) => p.x < -slack * w || p.y < -slack * h || p.x > w * (1 + slack) || p.y > h * (1 + slack))) continue;
          let area = 0, square = 0;
          for (let i = 0; i < 4; i++) {
            const p = pts[i], q = pts[(i + 1) % 4], z = pts[(i + 3) % 4];
            area += p.x * q.y - q.x * p.y;
            const c = ((q.x - p.x) * (z.x - p.x) + (q.y - p.y) * (z.y - p.y)) /
              (Math.hypot(q.x - p.x, q.y - p.y) * Math.hypot(z.x - p.x, z.y - p.y));
            square = Math.max(square, Math.abs(c));
          }
          area /= 2 * n;
          if (area < 0.1 || square > 0.6) continue;
          const lines = [level[t], upright[r], level[b], upright[l]];
          const borders = lines.filter((x) => x.border).length;
          if (borders > 2) continue;
          const shape = (0.75 + 0.25 * Math.sqrt(area)) * (1 - 0.25 * square) / 4;
          let score = 0, darker = 0, ok = true;
          for (let i = 0; i < 4 && ok; i++) {
            if (lines[i].border) { score += 0.3; continue; }
            const a = pts[i], b2 = pts[(i + 1) % 4];
            const light = support(a, b2, 1), dark = support(a, b2, -1);
            const s = dark.hit > light.hit + 0.15 ? dark : light;
            if (s === dark) darker++;
            if (s.hit < (borders === 2 ? 0.8 : 0.5)) ok = false;
            score += 0.65 * s.hit + 0.35 * s.strength;
            if ((score + 3 - i) * shape <= bestScore) ok = false; // cannot win any more
          }
          if (!ok) continue;
          // A shaded sheet on a pale desk can be darker on some sides, but it is the less likely reading.
          score *= shape * (1 - 0.05 * darker);
          if (score > bestScore) { bestScore = score; best = pts; }
        }
      }
    }
  if (!best || bestScore < 0.53) return null;

  const norm = (p: Pt) => ({
    x: Math.min(1, Math.max(0, (p.x + 0.5) / w)),
    y: Math.min(1, Math.max(0, (p.y + 0.5) / h)),
  });
  const quad: CropQuad = { tl: norm(best[0]), tr: norm(best[1]), br: norm(best[2]), bl: norm(best[3]) };
  return isConvexQuad(quad) ? quad : null;
}
