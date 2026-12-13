import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { Resvg } from '@resvg/resvg-js';
import {
  TARGET_SLIDE_W,
  renderPresentationToSvgSlides,
  type RenderedSlideSvg,
} from '../shared/presentationRenderer';
import { UPLOADS_DIR, uuid } from './db';

const execFileAsync = promisify(execFile);

export interface ImportedSlideResult {
  title: string;
  body: string;
  notes: string;
  background_url: string;
  layout_type: string;
  render_mode: 'image_slide';
  slide_image_url: string;
  canvas_json: string;
}

export interface ImportedPresentationResult {
  title: string;
  description: string;
  aspectRatio: '16:9' | '4:3';
  sourceFormat: 'pdf' | 'pptx' | 'ppt';
  slides: ImportedSlideResult[];
}

async function resolveCommandExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync('which', [cmd], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function writeRenderedSvgsToUploads(
  renderedSlides: RenderedSlideSvg[]
): ImportedSlideResult[] {
  const slides: ImportedSlideResult[] = [];

  for (const slide of renderedSlides) {
    const resvg = new Resvg(slide.svg, {
      fitTo: { mode: 'width', value: TARGET_SLIDE_W },
      font: {
        loadSystemFonts: true,
        defaultFontFamily: 'Liberation Sans',
      },
    });
    const pngBuffer = resvg.render().asPng();
    const destName = `slide-${uuid()}.png`;
    const destPath = path.resolve(UPLOADS_DIR, destName);
    if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
      throw new Error('Ruta de archivo de destino inválida.');
    }
    fs.writeFileSync(destPath, pngBuffer);
    const url = `/uploads/${destName}`;

    slides.push({
      title: slide.title,
      body: slide.body,
      notes: slide.notes,
      background_url: url,
      layout_type: 'image',
      render_mode: 'image_slide',
      slide_image_url: url,
      canvas_json: '',
    });
  }

  return slides;
}

export async function importPdfSlides(
  buffer: Buffer,
  originalName: string
): Promise<ImportedPresentationResult> {
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('El archivo PDF no tiene una cabecera %PDF- válida.');
  }
  const hasGs = await resolveCommandExists('gs');
  if (!hasGs) {
    throw new Error('Ghostscript no está disponible en el servidor para convertir PDF.');
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-pdf-'));
  const inputPdf = path.join(tempDir, 'input.pdf');
  const outputPattern = path.join(tempDir, 'page-%04d.png');

  try {
    fs.writeFileSync(inputPdf, buffer);
    await execFileAsync(
      'gs',
      [
        '-dSAFER',
        '-dBATCH',
        '-dNOPAUSE',
        '-sDEVICE=png16m',
        '-r150',
        '-dTextAlphaBits=4',
        '-dGraphicsAlphaBits=4',
        '-dUseCropBox',
        '-dLastPage=150',
        `-sOutputFile=${outputPattern}`,
        inputPdf,
      ],
      { timeout: 90000 }
    );

    const files = fs
      .readdirSync(tempDir)
      .filter((f) => /^page-\d+\.png$/i.test(f))
      .sort();

    if (files.length === 0) {
      throw new Error('No se pudieron extraer páginas del PDF. Verifica que no esté protegido con contraseña.');
    }

    const slides: ImportedSlideResult[] = [];
    const baseTitle = originalName.replace(/\.[^.]+$/, '') || 'Presentación PDF';

    for (let i = 0; i < files.length; i++) {
      const srcPath = path.join(tempDir, files[i]);
      const destName = `slide-${uuid()}.png`;
      const destPath = path.resolve(UPLOADS_DIR, destName);
      if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
        throw new Error('Ruta de archivo de destino inválida.');
      }
      fs.copyFileSync(srcPath, destPath);
      const url = `/uploads/${destName}`;
      slides.push({
        title: `Pág. ${i + 1}`,
        body: '',
        notes: '',
        background_url: url,
        layout_type: 'image',
        render_mode: 'image_slide',
        slide_image_url: url,
        canvas_json: '',
      });
    }

    return {
      title: baseTitle,
      description: `Importado desde PDF (${slides.length} páginas)`,
      aspectRatio: '16:9',
      sourceFormat: 'pdf',
      slides,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function importPptxSlides(
  buffer: Buffer,
  originalName: string
): Promise<ImportedPresentationResult> {
  const rendered = await renderPresentationToSvgSlides(new Uint8Array(buffer), originalName);
  const slides = writeRenderedSvgsToUploads(rendered.slides);
  return {
    title: rendered.title,
    description: rendered.description,
    aspectRatio: rendered.aspectRatio,
    sourceFormat: rendered.sourceFormat,
    slides,
  };
}

export async function importPresentationBuffer(
  buffer: Buffer,
  filename: string
): Promise<ImportedPresentationResult> {
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.pdf') {
    return importPdfSlides(buffer, filename);
  }

  // Some renamed .ppt files are actually OpenXML ZIP archives (PK..)
  const isZipHeader = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (ext === '.pptx' || isZipHeader) {
    return importPptxSlides(buffer, filename);
  }

  if (ext === '.ppt') {
    // Prefer LibreOffice/soffice when installed on the host for 100% desktop parity
    const hasSoffice = await resolveCommandExists('soffice');
    const hasLibreOffice = hasSoffice || (await resolveCommandExists('libreoffice'));
    if (hasLibreOffice) {
      const cmd = hasSoffice ? 'soffice' : 'libreoffice';
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-ppt-'));
      const inPpt = path.join(tempDir, 'input.ppt');
      try {
        fs.writeFileSync(inPpt, buffer);
        await execFileAsync(cmd, ['--headless', '--convert-to', 'pdf', '--outdir', tempDir, inPpt], {
          timeout: 60000,
        });
        const pdfOut = path.join(tempDir, 'input.pdf');
        if (fs.existsSync(pdfOut)) {
          const pdfBuf = fs.readFileSync(pdfOut);
          const pdfResult = await importPdfSlides(pdfBuf, filename);
          return {
            ...pdfResult,
            sourceFormat: 'ppt',
            description: `Importado desde PowerPoint 97-2003 (.ppt · ${pdfResult.slides.length} diapositivas)`,
          };
        }
      } catch {
        // Fall back to built-in pure-JS OLE2 renderer below
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }

    const rendered = await renderPresentationToSvgSlides(new Uint8Array(buffer), filename);
    const slides = writeRenderedSvgsToUploads(rendered.slides);
    return {
      title: rendered.title,
      description: rendered.description,
      aspectRatio: rendered.aspectRatio,
      sourceFormat: 'ppt',
      slides,
    };
  }

  throw new Error('Formato no soportado. Usa archivos .pdf, .pptx o .ppt.');
}
