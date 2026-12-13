export const TARGET_SLIDE_W = 1920;
export const TARGET_SLIDE_H = 1080;

export interface RenderedSlideSvg {
  title: string;
  body: string;
  notes: string;
  svg: string;
  aspectRatio: '16:9' | '4:3';
  width: number;
  height: number;
}

export interface RenderedPresentationSvg {
  title: string;
  description: string;
  sourceFormat: 'pptx' | 'ppt';
  aspectRatio: '16:9' | '4:3';
  slides: RenderedSlideSvg[];
}

export function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
    binary += String.fromCharCode(...slice);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function guessImageMime(name: string): string {
  const clean = String(name || '').toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.bmp')) return 'image/bmp';
  return 'image/png';
}

export function mapSlideFontFamily(rawFont?: string): string {
  const f = (rawFont || '').toLowerCase();
  if (f.includes('mono') || f.includes('courier') || f.includes('consolas')) {
    return 'JetBrains Mono, Liberation Mono, monospace';
  }
  if (
    f.includes('serif') ||
    f.includes('georgia') ||
    f.includes('times') ||
    f.includes('garamond') ||
    f.includes('playfair') ||
    f.includes('cambria')
  ) {
    return 'Liberation Serif, DejaVu Serif, Georgia, serif';
  }
  return 'Plus Jakarta Sans, Liberation Sans, Noto Sans, DejaVu Sans, sans-serif';
}

export function wrapSlideTextLines(text: string, maxWidthPx: number, fontSizePx: number): string[] {
  const safeWidth = Math.max(40, maxWidthPx);
  const avgChar = Math.max(5, fontSizePx * 0.54);
  const maxChars = Math.max(4, Math.floor(safeWidth / avgChar));
  const rawParagraphs = text.replace(/\r\n?/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of rawParagraphs) {
    const trimmed = para.trimEnd();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        if (word.length <= maxChars) {
          current = word;
        } else {
          for (let i = 0; i < word.length; i += maxChars) {
            lines.push(word.slice(i, i + maxChars));
          }
        }
      } else if (current.length + 1 + word.length <= maxChars) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        if (word.length <= maxChars) {
          current = word;
        } else {
          current = '';
          for (let i = 0; i < word.length; i += maxChars) {
            const chunk = word.slice(i, i + maxChars);
            if (i + maxChars >= word.length) current = chunk;
            else lines.push(chunk);
          }
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export function isHexColorDark(hexColor?: string | null): boolean {
  if (!hexColor || !/^#[0-9a-f]{6}$/i.test(hexColor)) return false;
  const r = parseInt(hexColor.slice(1, 3), 16);
  const g = parseInt(hexColor.slice(3, 5), 16);
  const b = parseInt(hexColor.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.48;
}

export function extractBaseTitle(filename: string, fallback = 'Presentación PowerPoint'): string {
  const base = String(filename || '').replace(/\.[^.]+$/, '').trim();
  return base || fallback;
}
