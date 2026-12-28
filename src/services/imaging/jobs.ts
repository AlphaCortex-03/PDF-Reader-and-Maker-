import type { CropQuad } from '../../types';
import { canvasToBlob, decodeImage, detectQuad, FULL_QUAD, releaseCanvas, renderEdited, type ImageEdits } from './index';

/** The slow photo work. Runs in the background worker, or on the page itself where workers are unavailable. */
export const jobs = {
  /** A new photo: its size, a screen-size copy, and where the page is. */
  async prepare(source: Blob, previewPx: number, detect: boolean) {
    const bmp = await decodeImage(source);
    const { width, height } = bmp;
    const crop: CropQuad | null = detect ? detectQuad(bmp, width, height) : null;
    const small = renderEdited(bmp, width, height, { filter: 'original', rotation: 0, crop: FULL_QUAD }, previewPx);
    bmp.close();
    const preview = await canvasToBlob(small, 'image/jpeg', 0.9);
    releaseCanvas(small);
    return { width, height, crop, preview };
  },
  async render(source: Blob, edits: ImageEdits, maxDim: number, quality: number) {
    const bmp = await decodeImage(source);
    const canvas = renderEdited(bmp, bmp.width, bmp.height, edits, maxDim);
    bmp.close();
    const { width, height } = canvas;
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    releaseCanvas(canvas);
    return { blob, width, height };
  },
  async detect(picture: Blob | ImageBitmap): Promise<CropQuad | null> {
    const bmp = picture instanceof Blob ? await decodeImage(picture) : picture;
    const quad = detectQuad(bmp, bmp.width, bmp.height);
    bmp.close();
    return quad;
  },
};
