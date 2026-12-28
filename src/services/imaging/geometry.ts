import type { CropQuad } from '../../types';
import type { PixelImage } from './filters';

export const FULL_QUAD: CropQuad = {
  tl: { x: 0, y: 0 },
  tr: { x: 1, y: 0 },
  br: { x: 1, y: 1 },
  bl: { x: 0, y: 1 },
};

export function isFullQuad(q: CropQuad): boolean {
  const e = 0.004;
  return q.tl.x < e && q.tl.y < e && q.tr.x > 1 - e && q.tr.y < e &&
    q.br.x > 1 - e && q.br.y > 1 - e && q.bl.x < e && q.bl.y > 1 - e;
}

export function isRectQuad(q: CropQuad): boolean {
  const e = 0.004;
  return Math.abs(q.tl.y - q.tr.y) < e && Math.abs(q.bl.y - q.br.y) < e &&
    Math.abs(q.tl.x - q.bl.x) < e && Math.abs(q.tr.x - q.br.x) < e;
}

/** A crop is usable only when its corners are in order and it encloses some area. */
export function isConvexQuad(q: CropQuad): boolean {
  const p = [q.tl, q.tr, q.br, q.bl];
  return p.every((a, i) => {
    const b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.0004;
  });
}

export function quadSize(q: CropQuad, w: number, h: number) {
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);
  return {
    width: Math.max(d(q.tl, q.tr), d(q.bl, q.br)),
    height: Math.max(d(q.tl, q.bl), d(q.tr, q.br)),
  };
}

/** Projective transform taking the unit square to the quad. */
export function unitToQuad(q: CropQuad): number[] {
  const { tl: a, tr: b, br: c, bl: d } = q;
  const dx1 = b.x - c.x, dx2 = d.x - c.x, sx = a.x - b.x + c.x - d.x;
  const dy1 = b.y - c.y, dy2 = d.y - c.y, sy = a.y - b.y + c.y - d.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const i = (dx1 * sy - sx * dy1) / det;
  return [b.x - a.x + g * b.x, d.x - a.x + i * d.x, a.x, b.y - a.y + g * b.y, d.y - a.y + i * d.y, a.y, g, i];
}

/** Perspective-correct unwarp with bilinear sampling. */
export function warpQuad(src: PixelImage, quad: CropQuad, outW: number, outH: number): PixelImage {
  const { data: s, width: w, height: h } = src;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const m = unitToQuad(quad);
  for (let y = 0, o = 0; y < outH; y++) {
    const v = (y + 0.5) / outH;
    for (let x = 0; x < outW; x++, o += 4) {
      const u = (x + 0.5) / outW;
      const z = m[6] * u + m[7] * v + 1;
      const fx = Math.min(w - 1.001, Math.max(0, ((m[0] * u + m[1] * v + m[2]) / z) * w - 0.5));
      const fy = Math.min(h - 1.001, Math.max(0, ((m[3] * u + m[4] * v + m[5]) / z) * h - 0.5));
      const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
      const i = (iy * w + ix) * 4, j = i + w * 4;
      const k00 = (1 - tx) * (1 - ty), k10 = tx * (1 - ty), k01 = (1 - tx) * ty, k11 = tx * ty;
      for (let c = 0; c < 3; c++)
        out[o + c] = s[i + c] * k00 + s[i + 4 + c] * k10 + s[j + c] * k01 + s[j + 4 + c] * k11;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}
