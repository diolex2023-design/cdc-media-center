import { renderPptBinaryToSvgSlides } from './pptBinaryRenderer';
import { renderPptxToSvgSlides } from './pptxSvgRenderer';
import type { RenderedPresentationSvg } from './presentationSvgUtils';

export type { RenderedPresentationSvg, RenderedSlideSvg } from './presentationSvgUtils';
export { TARGET_SLIDE_H, TARGET_SLIDE_W } from './presentationSvgUtils';

export async function renderPresentationToSvgSlides(
  bytes: Uint8Array,
  filename: string,
  onProgress?: (current: number, total: number) => void
): Promise<RenderedPresentationSvg> {
  const lower = String(filename || '').toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  const isZipHeader = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle2Header =
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;

  if (isZipHeader || (ext === '.pptx' && !isOle2Header)) {
    return renderPptxToSvgSlides(bytes, filename, onProgress);
  }

  if (isOle2Header || ext === '.ppt') {
    return renderPptBinaryToSvgSlides(bytes, filename, onProgress);
  }

  throw new Error('Formato no soportado. Usa archivos .pptx, .ppt o .pdf.');
}
