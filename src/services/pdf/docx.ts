import mammoth from 'mammoth';
import { htmlToPdf } from './flow';

export async function convertDocxToPdf(arrayBuffer: ArrayBuffer): Promise<Uint8Array> {
  const { value } = await mammoth.convertToHtml({ arrayBuffer });
  return htmlToPdf(new DOMParser().parseFromString(value, 'text/html').body);
}
