import {
  TARGET_SLIDE_H,
  TARGET_SLIDE_W,
  renderPresentationToSvgSlides,
} from '../../shared/presentationRenderer';

// firestore.rules enforces slideImageUrl.size() <= 350000
const MAX_CLOUD_DATA_URI_CHARS = 335_000;

export interface BrowserImportedSlidePayload {
  title: string;
  body: string;
  notes: string;
  background_url: string;
  layout_type: 'image';
  render_mode: 'image_slide';
  slide_image_url: string;
  canvas_json: string;
}

export interface BrowserImportedPresentationPayload {
  title: string;
  description: string;
  aspectRatio: '16:9' | '4:3';
  sourceFormat: 'pptx' | 'ppt';
  slides: BrowserImportedSlidePayload[];
}

export interface BrowserImportProgress {
  stage: 'parsing' | 'rasterizing';
  current: number;
  total: number;
}

const COMPRESSION_LADDER: Array<{
  width: number;
  height: number;
  mime: 'image/webp' | 'image/jpeg';
  quality: number;
}> = [
  { width: TARGET_SLIDE_W, height: TARGET_SLIDE_H, mime: 'image/webp', quality: 0.86 },
  { width: TARGET_SLIDE_W, height: TARGET_SLIDE_H, mime: 'image/webp', quality: 0.72 },
  { width: 1600, height: 900, mime: 'image/webp', quality: 0.72 },
  { width: 1280, height: 720, mime: 'image/jpeg', quality: 0.78 },
  { width: 1280, height: 720, mime: 'image/jpeg', quality: 0.64 },
  { width: 960, height: 540, mime: 'image/jpeg', quality: 0.66 },
  { width: 960, height: 540, mime: 'image/jpeg', quality: 0.5 },
  { width: 854, height: 480, mime: 'image/jpeg', quality: 0.44 },
];

async function loadSvgAsImage(svg: string): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => undefined);
        }
      } finally {
        resolve({
          img,
          revoke: () => URL.revokeObjectURL(blobUrl),
        });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      reject(new Error('No se pudo renderizar una diapositiva SVG en el navegador.'));
    };
    img.src = blobUrl;
  });
}

export async function rasterizeSvgToCompactDataUri(
  svg: string,
  maxChars = MAX_CLOUD_DATA_URI_CHARS
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('El rasterizador de diapositivas requiere un navegador activo.');
  }

  const { img, revoke } = await loadSvgAsImage(svg);
  try {
    const canvas = document.createElement('canvas');
    let lastAttempt = '';

    for (const step of COMPRESSION_LADDER) {
      canvas.width = step.width;
      canvas.height = step.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('No se pudo inicializar el lienzo 2D para exportar la diapositiva.');
      }
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, step.width, step.height);
      ctx.drawImage(img, 0, 0, step.width, step.height);

      const candidate = canvas.toDataURL(step.mime, step.quality);
      lastAttempt = candidate;

      // Some engines fall back to image/png when webp isn't supported; verify length & continue ladder if needed
      if (candidate.startsWith('data:image/') && candidate.length <= maxChars) {
        return candidate;
      }
    }

    if (lastAttempt.startsWith('data:image/') && lastAttempt.length <= 348_000) {
      return lastAttempt;
    }

    throw new Error('Una diapositiva con imagen muy pesada superó el límite permitido de almacenamiento.');
  } finally {
    revoke();
  }
}

export async function importPresentationInBrowser(
  file: File,
  options?: {
    title?: string;
    onProgress?: (progress: BrowserImportProgress) => void;
  }
): Promise<BrowserImportedPresentationPayload> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const rendered = await renderPresentationToSvgSlides(bytes, file.name, (current, total) => {
    options?.onProgress?.({ stage: 'parsing', current, total });
  });

  const slides: BrowserImportedSlidePayload[] = [];
  const total = rendered.slides.length;

  for (let i = 0; i < total; i++) {
    const slide = rendered.slides[i];
    options?.onProgress?.({ stage: 'rasterizing', current: i + 1, total });
    const dataUri = await rasterizeSvgToCompactDataUri(slide.svg);
    slides.push({
      title: slide.title,
      body: slide.body,
      notes: slide.notes,
      // background_url must remain empty (non-data) to satisfy firestore.rules isSafeMediaUrl(backgroundUrl, false)
      background_url: '',
      layout_type: 'image',
      render_mode: 'image_slide',
      slide_image_url: dataUri,
      canvas_json: '',
    });
  }

  return {
    title: options?.title?.trim() || rendered.title,
    description: rendered.description,
    aspectRatio: rendered.aspectRatio,
    sourceFormat: rendered.sourceFormat,
    slides,
  };
}
