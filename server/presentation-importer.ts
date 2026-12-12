import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { Resvg } from '@resvg/resvg-js';
import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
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
  sourceFormat: 'pdf' | 'pptx';
  slides: ImportedSlideResult[];
}

const TARGET_W = 1920;
const TARGET_H = 1080;
const MAX_ZIP_ENTRIES = 2500;
const MAX_DECOMPRESSED_BYTES = 180 * 1024 * 1024;

const objParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: false,
  trimValues: false,
  processEntities: false,
});

const orderedParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  preserveOrder: true,
  trimValues: false,
  processEntities: false,
});

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function extractRunText(run: any): string {
  const t = run?.['a:t'];
  if (typeof t === 'string' || typeof t === 'number') return String(t);
  if (t && typeof t === 'object' && (typeof t['#text'] === 'string' || typeof t['#text'] === 'number')) {
    return String(t['#text']);
  }
  return '';
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function guessMimeFromName(name: string): string {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.bmp') return 'image/bmp';
  return 'image/png';
}

async function resolveCommandExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync('which', [cmd], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function resolveZipRelativePath(baseFilePath: string, target: string): string {
  if (!target) return '';
  if (target.startsWith('/')) {
    const clean = path.posix.normalize(target.replace(/^\/+/, ''));
    return clean.startsWith('..') ? '' : clean;
  }
  const baseDir = path.posix.dirname(baseFilePath);
  const clean = path.posix.normalize(path.posix.join(baseDir, target));
  return clean.startsWith('..') ? '' : clean;
}

function assertSafeZipArchive(zip: JSZip): void {
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error('El archivo PPTX contiene demasiadas entradas internas y excede el límite de seguridad.');
  }
  let declaredTotal = 0;
  for (const entry of entries) {
    const uSize = Number((entry as any)?._data?.uncompressedSize || 0);
    if (Number.isFinite(uSize) && uSize > 0) {
      declaredTotal += uSize;
      if (declaredTotal > MAX_DECOMPRESSED_BYTES) {
        throw new Error('El archivo PPTX excede el límite máximo de descompresión permitido (180 MB).');
      }
    }
  }
}

async function readRelsMap(
  zip: JSZip,
  partPath: string
): Promise<Map<string, { type: string; target: string }>> {
  const map = new Map<string, { type: string; target: string }>();
  const dir = path.posix.dirname(partPath);
  const base = path.posix.basename(partPath);
  const relsPath = path.posix.join(dir, '_rels', `${base}.rels`);
  const file = zip.file(relsPath);
  if (!file) return map;
  try {
    const xml = await file.async('text');
    const parsed = objParser.parse(xml);
    const rels = asArray(parsed?.Relationships?.Relationship);
    for (const r of rels) {
      const id = r?.['@_Id'];
      const target = r?.['@_Target'];
      const type = r?.['@_Type'] || '';
      if (id && target) {
        map.set(String(id), {
          type: String(type),
          target: resolveZipRelativePath(partPath, String(target)),
        });
      }
    }
  } catch {
    // ignore malformed rels
  }
  return map;
}

async function readZipImageDataUri(zip: JSZip, zipPath: string): Promise<string | null> {
  if (!zipPath) return null;
  const f = zip.file(zipPath);
  if (!f) return null;
  const ext = path.extname(zipPath).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext)) {
    return null;
  }
  try {
    const buf = await f.async('nodebuffer');
    if (buf.length > 25 * 1024 * 1024) return null;
    const mime = guessMimeFromName(zipPath);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

type ThemeColors = Record<string, string>;

function applyColorTransforms(hex: string, colorNode: any): { color: string; opacity: number } {
  let r = parseInt(hex.slice(1, 3), 16) || 0;
  let g = parseInt(hex.slice(3, 5), 16) || 0;
  let b = parseInt(hex.slice(5, 7), 16) || 0;
  let opacity = 1;

  if (colorNode?.['a:alpha']?.['@_val'] !== undefined) {
    const val = Number(colorNode['a:alpha']['@_val']);
    if (Number.isFinite(val)) opacity = Math.max(0, Math.min(1, val / 100000));
  }
  if (colorNode?.['a:tint']?.['@_val'] !== undefined) {
    const t = Math.max(0, Math.min(1, Number(colorNode['a:tint']['@_val']) / 100000));
    r = Math.round(r + (255 - r) * (1 - t));
    g = Math.round(g + (255 - g) * (1 - t));
    b = Math.round(b + (255 - b) * (1 - t));
  }
  if (colorNode?.['a:shade']?.['@_val'] !== undefined) {
    const s = Math.max(0, Math.min(1, Number(colorNode['a:shade']['@_val']) / 100000));
    r = Math.round(r * s);
    g = Math.round(g * s);
    b = Math.round(b * s);
  }
  if (colorNode?.['a:lumMod']?.['@_val'] !== undefined) {
    const m = Math.max(0, Math.min(2, Number(colorNode['a:lumMod']['@_val']) / 100000));
    const off = Number(colorNode?.['a:lumOff']?.['@_val'] ?? 0) / 100000;
    r = Math.max(0, Math.min(255, Math.round(r * m + 255 * off)));
    g = Math.max(0, Math.min(255, Math.round(g * m + 255 * off)));
    b = Math.max(0, Math.min(255, Math.round(b * m + 255 * off)));
  }

  const out = `#${[r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
  return { color: out, opacity };
}

function resolveColorNode(fillNode: any, themeColors: ThemeColors): { color: string; opacity: number } | null {
  if (!fillNode || typeof fillNode !== 'object') return null;
  if (fillNode['a:srgbClr']) {
    const node = fillNode['a:srgbClr'];
    const val = String(node?.['@_val'] || '000000').replace(/[^0-9A-Fa-f]/g, '').slice(0, 6).padEnd(6, '0');
    return applyColorTransforms(`#${val}`, node);
  }
  if (fillNode['a:schemeClr']) {
    const node = fillNode['a:schemeClr'];
    const key = String(node?.['@_val'] || 'dk1');
    const mapped =
      key === 'tx1'
        ? themeColors.dk1
        : key === 'bg1'
        ? themeColors.lt1
        : key === 'tx2'
        ? themeColors.dk2
        : key === 'bg2'
        ? themeColors.lt2
        : themeColors[key];
    const base = mapped || (key.includes('lt') || key.includes('bg') ? '#FFFFFF' : '#111827');
    return applyColorTransforms(base, node);
  }
  if (fillNode['a:prstClr']?.['@_val']) {
    const p = String(fillNode['a:prstClr']['@_val']).toLowerCase();
    const map: Record<string, string> = {
      white: '#FFFFFF',
      black: '#000000',
      red: '#EF4444',
      blue: '#2563EB',
      green: '#16A34A',
      yellow: '#EAB308',
      gray: '#6B7280',
    };
    return applyColorTransforms(map[p] || '#000000', fillNode['a:prstClr']);
  }
  return null;
}

async function parseThemeColors(zip: JSZip): Promise<ThemeColors> {
  const defaults: ThemeColors = {
    dk1: '#111827',
    lt1: '#FFFFFF',
    dk2: '#1E293B',
    lt2: '#F1F5F9',
    accent1: '#2563EB',
    accent2: '#06B6D4',
    accent3: '#10B981',
    accent4: '#F59E0B',
    accent5: '#8B5CF6',
    accent6: '#EC4899',
  };
  const themeFile = zip.file('ppt/theme/theme1.xml');
  if (!themeFile) return defaults;
  try {
    const xml = await themeFile.async('text');
    const parsed = objParser.parse(xml);
    const clrScheme = parsed?.['a:theme']?.['a:themeElements']?.['a:clrScheme'];
    if (!clrScheme) return defaults;
    for (const key of Object.keys(defaults)) {
      const slot = clrScheme[`a:${key}`];
      if (!slot) continue;
      const rawHex = slot['a:srgbClr']?.['@_val'] || slot['a:sysClr']?.['@_lastClr'];
      if (rawHex) {
        const cleanHex = String(rawHex)
          .replace(/[^0-9A-Fa-f]/g, '')
          .slice(0, 6)
          .padEnd(6, '0');
        defaults[key] = `#${cleanHex}`;
      }
    }
  } catch {
    // keep defaults
  }
  return defaults;
}

function mapFontFamily(rawFont?: string): string {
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
    return 'Liberation Serif, DejaVu Serif, serif';
  }
  return 'Liberation Sans, Noto Sans, DejaVu Sans, sans-serif';
}

function wrapLines(text: string, maxWidthPx: number, fontSizePx: number): string[] {
  const safeWidth = Math.max(40, maxWidthPx);
  const avgChar = Math.max(5, fontSizePx * 0.54);
  const maxChars = Math.max(4, Math.floor(safeWidth / avgChar));
  const rawParagraphs = text.split('\n');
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

// Helpers for fast-xml-parser `preserveOrder: true` trees
function oTagName(node: any): string {
  if (!node || typeof node !== 'object') return '';
  return Object.keys(node).find((k) => k !== ':@' && k !== '#text') || '';
}

function oChildren(node: any): any[] {
  const tag = oTagName(node);
  if (!tag) return [];
  const val = node[tag];
  return Array.isArray(val) ? val : [];
}

function oFind(nodes: any[], tag: string): any | undefined {
  for (const n of nodes) {
    if (oTagName(n) === tag) return n;
  }
  return undefined;
}

function oAttrs(node: any): Record<string, string> {
  return (node?.[':@'] || {}) as Record<string, string>;
}

function orderedToObj(nodes: any[]): any {
  const out: any = {};
  for (const n of nodes) {
    const tag = oTagName(n);
    if (!tag) continue;
    const attrs = oAttrs(n);
    const children = oChildren(n);
    const childObj = children.length ? orderedToObj(children) : {};
    const textNode = children.find((c) => typeof c?.['#text'] === 'string');
    const merged: any = { ...attrs, ...childObj };
    if (textNode) merged['#text'] = textNode['#text'];
    if (out[tag] !== undefined) {
      out[tag] = Array.isArray(out[tag]) ? [...out[tag], merged] : [out[tag], merged];
    } else {
      out[tag] = merged;
    }
  }
  return out;
}

async function resolveBackgroundSvg(
  partObj: any,
  rels: Map<string, { type: string; target: string }>,
  zip: JSZip,
  themeColors: ThemeColors,
  gradCounter: { n: number }
): Promise<{ defs: string[]; body: string } | null> {
  const cSld = partObj?.['p:sld']?.['p:cSld'] || partObj?.['p:sldLayout']?.['p:cSld'] || partObj?.['p:sldMaster']?.['p:cSld'];
  const bg = cSld?.['p:bg'];
  if (!bg) return null;

  if (bg['p:bgPr']) {
    const pr = bg['p:bgPr'];
    if (pr['a:blipFill']?.['a:blip']?.['@_r:embed']) {
      const rId = String(pr['a:blipFill']['a:blip']['@_r:embed']);
      const rel = rels.get(rId);
      const dataUri = rel ? await readZipImageDataUri(zip, rel.target) : null;
      if (dataUri) {
        return {
          defs: [],
          body: `<image href="${dataUri}" x="0" y="0" width="${TARGET_W}" height="${TARGET_H}" preserveAspectRatio="xMidYMid slice" />`,
        };
      }
    }
    if (pr['a:gradFill']) {
      const stops = asArray(pr['a:gradFill']?.['a:gsLst']?.['a:gs']);
      if (stops.length >= 2) {
        const gid = `bggrad_${++gradCounter.n}`;
        const angle = Number(pr['a:gradFill']?.['a:lin']?.['@_ang'] ?? 0) / 60000;
        const rad = (angle * Math.PI) / 180;
        const x2 = (50 + Math.cos(rad) * 50).toFixed(1);
        const y2 = (50 + Math.sin(rad) * 50).toFixed(1);
        const x1 = (50 - Math.cos(rad) * 50).toFixed(1);
        const y1 = (50 - Math.sin(rad) * 50).toFixed(1);
        const stopTags = stops
          .map((gs: any) => {
            const pos = Math.max(0, Math.min(100, Number(gs?.['@_pos'] ?? 0) / 1000));
            const col = resolveColorNode(gs, themeColors) || { color: '#0B0F17', opacity: 1 };
            return `<stop offset="${pos}%" stop-color="${col.color}" stop-opacity="${col.opacity}" />`;
          })
          .join('');
        return {
          defs: [
            `<linearGradient id="${gid}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">${stopTags}</linearGradient>`,
          ],
          body: `<rect x="0" y="0" width="${TARGET_W}" height="${TARGET_H}" fill="url(#${gid})" />`,
        };
      }
    }
    if (pr['a:solidFill'] || pr['a:srgbClr'] || pr['a:schemeClr']) {
      const col = resolveColorNode(pr['a:solidFill'] || pr, themeColors);
      if (col) {
        return {
          defs: [],
          body: `<rect x="0" y="0" width="${TARGET_W}" height="${TARGET_H}" fill="${col.color}" fill-opacity="${col.opacity}" />`,
        };
      }
    }
  }

  if (bg['p:bgRef']) {
    const col = resolveColorNode(bg['p:bgRef'], themeColors);
    if (col) {
      return {
        defs: [],
        body: `<rect x="0" y="0" width="${TARGET_W}" height="${TARGET_H}" fill="${col.color}" fill-opacity="${col.opacity}" />`,
      };
    }
  }
  return null;
}

export async function importPdfSlides(buffer: Buffer, originalName: string): Promise<ImportedPresentationResult> {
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
      sourceFormat: 'pdf',
      slides,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function importPptxSlides(buffer: Buffer, originalName: string): Promise<ImportedPresentationResult> {
  const zip = await JSZip.loadAsync(buffer);
  assertSafeZipArchive(zip);
  const presFile = zip.file('ppt/presentation.xml');
  if (!presFile) {
    throw new Error('El archivo PPTX no contiene estructura válida de PowerPoint.');
  }

  const presXml = await presFile.async('text');
  const presObj = objParser.parse(presXml);
  const presRels = await readRelsMap(zip, 'ppt/presentation.xml');
  const themeColors = await parseThemeColors(zip);

  const sldSz = presObj?.['p:presentation']?.['p:sldSz'];
  const emuW = Number(sldSz?.['@_cx'] ?? 12192000) || 12192000;
  const emuH = Number(sldSz?.['@_cy'] ?? 6858000) || 6858000;

  // Map slide dimensions into 1920x1080 preserving aspect ratio (letterbox/pillarbox if 4:3)
  const fitScale = Math.min(TARGET_W / emuW, TARGET_H / emuH);
  const offsetX = (TARGET_W - emuW * fitScale) / 2;
  const offsetY = (TARGET_H - emuH * fitScale) / 2;
  const toX = (emu: number) => offsetX + emu * fitScale;
  const toY = (emu: number) => offsetY + emu * fitScale;
  const toSize = (emu: number) => emu * fitScale;
  const fontScale = (emuW * fitScale) / 960; // 1pt = 1.333px at 960pt logical, scaled cleanly

  const sldIds = asArray(presObj?.['p:presentation']?.['p:sldIdLst']?.['p:sldId']);
  const slidePaths: string[] = [];
  for (const sid of sldIds) {
    const rId = String(sid?.['@_r:id'] || '');
    const rel = presRels.get(rId);
    if (rel?.target && zip.file(rel.target)) {
      slidePaths.push(rel.target);
    }
  }
  if (slidePaths.length === 0) {
    // Fallback sorted slide files
    zip.forEach((p) => {
      if (/^ppt\/slides\/slide\d+\.xml$/i.test(p)) slidePaths.push(p);
    });
    slidePaths.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  if (slidePaths.length === 0) {
    throw new Error('No se encontraron diapositivas dentro del archivo PPTX.');
  }

  const MAX_PPTX_SLIDES = 150;
  const cappedSlidePaths = slidePaths.slice(0, MAX_PPTX_SLIDES);
  const baseTitle = originalName.replace(/\.[^.]+$/, '') || 'Presentación PowerPoint';
  const slides: ImportedSlideResult[] = [];
  const gradCounter = { n: 0 };

  for (let sIdx = 0; sIdx < cappedSlidePaths.length; sIdx++) {
    const slidePath = cappedSlidePaths[sIdx];
    const slideXml = await zip.file(slidePath)!.async('text');
    const slideObj = objParser.parse(slideXml);
    const slideOrdered = orderedParser.parse(slideXml);
    const slideRels = await readRelsMap(zip, slidePath);

    // Resolve background from slide -> layout -> master
    let bgSvg: { defs: string[]; body: string } | null = await resolveBackgroundSvg(
      slideObj,
      slideRels,
      zip,
      themeColors,
      gradCounter
    );

    if (!bgSvg) {
      for (const rel of slideRels.values()) {
        if (rel.type.endsWith('/slideLayout') && zip.file(rel.target)) {
          const layoutObj = objParser.parse(await zip.file(rel.target)!.async('text'));
          const layoutRels = await readRelsMap(zip, rel.target);
          bgSvg = await resolveBackgroundSvg(layoutObj, layoutRels, zip, themeColors, gradCounter);
          if (!bgSvg) {
            for (const lRel of layoutRels.values()) {
              if (lRel.type.endsWith('/slideMaster') && zip.file(lRel.target)) {
                const masterObj = objParser.parse(await zip.file(lRel.target)!.async('text'));
                const masterRels = await readRelsMap(zip, lRel.target);
                bgSvg = await resolveBackgroundSvg(masterObj, masterRels, zip, themeColors, gradCounter);
                if (bgSvg) break;
              }
            }
          }
          if (bgSvg) break;
        }
      }
    }

    // Speaker notes extraction
    let notesText = '';
    for (const rel of slideRels.values()) {
      if (rel.type.endsWith('/notesSlide') && zip.file(rel.target)) {
        try {
          const notesObj = objParser.parse(await zip.file(rel.target)!.async('text'));
          const shapes = asArray(notesObj?.['p:notes']?.['p:cSld']?.['p:spTree']?.['p:sp']);
          const noteChunks: string[] = [];
          for (const sp of shapes) {
            const phType = sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'];
            if (phType === 'sldImg' || phType === 'sldNum') continue;
            const paras = asArray(sp?.['p:txBody']?.['a:p']);
            for (const p of paras) {
              const runs = asArray(p?.['a:r']).map((r: any) => String(r?.['a:t'] ?? '')).join('');
              if (runs.trim()) noteChunks.push(runs.trim());
            }
          }
          notesText = noteChunks.join('\n').trim();
        } catch {
          // ignore notes parse error
        }
      }
    }

    const svgDefs: string[] = [...(bgSvg?.defs || [])];
    const svgElements: string[] = [];
    const extractedTexts: string[] = [];
    let slideDetectedTitle = '';

    // Find p:spTree in ordered AST so paint order is preserved
    const pSldNode = oFind(slideOrdered, 'p:sld');
    const cSldNode = pSldNode ? oFind(oChildren(pSldNode), 'p:cSld') : undefined;
    const spTreeNode = cSldNode ? oFind(oChildren(cSldNode), 'p:spTree') : undefined;
    const treeItems = spTreeNode ? oChildren(spTreeNode) : [];

    const renderShapeTreeItem = async (
      node: any,
      groupOffsetX = 0,
      groupOffsetY = 0,
      groupScaleX = 1,
      groupScaleY = 1
    ): Promise<void> => {
      const tag = oTagName(node);
      if (!tag) return;

      if (tag === 'p:grpSp') {
        const obj = orderedToObj([node])['p:grpSp'];
        const xfrm = obj?.['p:grpSpPr']?.['a:xfrm'];
        const gx = Number(xfrm?.['a:off']?.['@_x'] ?? 0);
        const gy = Number(xfrm?.['a:off']?.['@_y'] ?? 0);
        const gw = Number(xfrm?.['a:ext']?.['@_cx'] ?? 0);
        const gh = Number(xfrm?.['a:ext']?.['@_cy'] ?? 0);
        const chOffX = Number(xfrm?.['a:chOff']?.['@_x'] ?? 0);
        const chOffY = Number(xfrm?.['a:chOff']?.['@_y'] ?? 0);
        const chExtW = Number(xfrm?.['a:chExt']?.['@_cx'] ?? gw) || 1;
        const chExtH = Number(xfrm?.['a:chExt']?.['@_cy'] ?? gh) || 1;
        const sx = gw ? (gw / chExtW) * groupScaleX : groupScaleX;
        const sy = gh ? (gh / chExtH) * groupScaleY : groupScaleY;
        const ox = groupOffsetX + (gx - chOffX * (gw / chExtW)) * groupScaleX;
        const oy = groupOffsetY + (gy - chOffY * (gh / chExtH)) * groupScaleY;

        for (const child of oChildren(node)) {
          await renderShapeTreeItem(child, ox, oy, sx, sy);
        }
        return;
      }

      if (tag === 'p:pic') {
        const pic = orderedToObj([node])['p:pic'];
        const xfrm = pic?.['p:spPr']?.['a:xfrm'];
        const x = toX(groupOffsetX + Number(xfrm?.['a:off']?.['@_x'] ?? 0) * groupScaleX);
        const y = toY(groupOffsetY + Number(xfrm?.['a:off']?.['@_y'] ?? 0) * groupScaleY);
        const w = toSize(Number(xfrm?.['a:ext']?.['@_cx'] ?? 0) * groupScaleX);
        const h = toSize(Number(xfrm?.['a:ext']?.['@_cy'] ?? 0) * groupScaleY);
        const rot = Number(xfrm?.['@_rot'] ?? 0) / 60000;
        const rId = String(pic?.['p:blipFill']?.['a:blip']?.['@_r:embed'] || '');
        const rel = slideRels.get(rId);
        const dataUri = rel ? await readZipImageDataUri(zip, rel.target) : null;
        if (dataUri && w > 1 && h > 1) {
          const cx = x + w / 2;
          const cy = y + h / 2;
          const transformAttr = rot ? ` transform="rotate(${rot.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"` : '';
          svgElements.push(
            `<image href="${dataUri}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" preserveAspectRatio="none"${transformAttr} />`
          );
        }
        return;
      }

      if (tag === 'p:graphicFrame') {
        const gf = orderedToObj([node])['p:graphicFrame'];
        const xfrm = gf?.['p:xfrm'];
        const x = toX(groupOffsetX + Number(xfrm?.['a:off']?.['@_x'] ?? 0) * groupScaleX);
        const y = toY(groupOffsetY + Number(xfrm?.['a:off']?.['@_y'] ?? 0) * groupScaleY);
        const w = toSize(Number(xfrm?.['a:ext']?.['@_cx'] ?? 0) * groupScaleX);
        const tbl = gf?.['a:graphic']?.['a:graphicData']?.['a:tbl'];
        if (tbl) {
          const cols = asArray(tbl?.['a:tblGrid']?.['a:gridCol']).map((c: any) => toSize(Number(c?.['@_w'] ?? 0)));
          const totalGridW = cols.reduce((s, c) => s + c, 0) || w || 800;
          const colWidths = cols.length ? cols.map((c) => (c / totalGridW) * w) : [w];
          const rows = asArray(tbl?.['a:tr']);
          let curY = y;
          for (const row of rows) {
            const rowH = Math.max(38, toSize(Number(row?.['@_h'] ?? 457200)));
            const cells = asArray(row?.['a:tc']);
            let curX = x;
            for (let cIdx = 0; cIdx < cells.length; cIdx++) {
              const cell = cells[cIdx];
              const cw = colWidths[cIdx] ?? colWidths[0] ?? 200;
              const fill = resolveColorNode(cell?.['a:tcPr']?.['a:solidFill'], themeColors);
              svgElements.push(
                `<rect x="${curX.toFixed(1)}" y="${curY.toFixed(1)}" width="${cw.toFixed(1)}" height="${rowH.toFixed(1)}" fill="${fill?.color || 'rgba(15,23,42,0.08)'}" fill-opacity="${fill?.opacity ?? 1}" stroke="#94A3B8" stroke-width="1" />`
              );
              const paras = asArray(cell?.['a:txBody']?.['a:p']);
              const txt = paras
                .map((p: any) => asArray(p?.['a:r']).map((r: any) => extractRunText(r)).join(''))
                .filter(Boolean)
                .join(' ');
              if (txt) {
                extractedTexts.push(txt);
                svgElements.push(
                  `<text x="${(curX + 12).toFixed(1)}" y="${(curY + rowH * 0.62).toFixed(1)}" font-family="Liberation Sans, sans-serif" font-size="20" fill="#111827">${escapeXml(txt.slice(0, 80))}</text>`
                );
              }
              curX += cw;
            }
            curY += rowH;
          }
        }
        return;
      }

      if (tag === 'p:sp') {
        const sp = orderedToObj([node])['p:sp'];
        const spPr = sp?.['p:spPr'];
        const xfrm = spPr?.['a:xfrm'];
        if (!xfrm) return;
        const x = toX(groupOffsetX + Number(xfrm?.['a:off']?.['@_x'] ?? 0) * groupScaleX);
        const y = toY(groupOffsetY + Number(xfrm?.['a:off']?.['@_y'] ?? 0) * groupScaleY);
        const w = toSize(Number(xfrm?.['a:ext']?.['@_cx'] ?? 0) * groupScaleX);
        const h = toSize(Number(xfrm?.['a:ext']?.['@_cy'] ?? 0) * groupScaleY);
        const rot = Number(xfrm?.['@_rot'] ?? 0) / 60000;
        const cx = x + w / 2;
        const cy = y + h / 2;
        const rotAttr = rot ? ` transform="rotate(${rot.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"` : '';

        // Fill + stroke for shape
        let fillStr = 'none';
        let fillOpacity = 1;
        if (spPr?.['a:solidFill']) {
          const fc = resolveColorNode(spPr['a:solidFill'], themeColors);
          if (fc) {
            fillStr = fc.color;
            fillOpacity = fc.opacity;
          }
        } else if (spPr?.['a:gradFill']) {
          const stops = asArray(spPr['a:gradFill']?.['a:gsLst']?.['a:gs']);
          if (stops.length >= 2) {
            const gid = `spgrad_${++gradCounter.n}`;
            const stopTags = stops
              .map((gs: any) => {
                const pos = Math.max(0, Math.min(100, Number(gs?.['@_pos'] ?? 0) / 1000));
                const col = resolveColorNode(gs, themeColors) || { color: '#1E293B', opacity: 1 };
                return `<stop offset="${pos}%" stop-color="${col.color}" stop-opacity="${col.opacity}" />`;
              })
              .join('');
            svgDefs.push(`<linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">${stopTags}</linearGradient>`);
            fillStr = `url(#${gid})`;
          }
        } else if (sp?.['p:style']?.['a:fillRef']) {
          const idx = Number(sp['p:style']['a:fillRef']['@_idx'] ?? 0);
          if (idx > 0) {
            const fc = resolveColorNode(sp['p:style']['a:fillRef'], themeColors);
            if (fc) {
              fillStr = fc.color;
              fillOpacity = fc.opacity;
            }
          }
        }

        let strokeStr = 'none';
        let strokeW = 0;
        if (spPr?.['a:ln'] && !spPr['a:ln']?.['a:noFill']) {
          const sc = resolveColorNode(spPr['a:ln']?.['a:solidFill'], themeColors);
          if (sc) {
            strokeStr = sc.color;
            strokeW = Math.max(1, toSize(Number(spPr['a:ln']?.['@_w'] ?? 12700)));
          }
        }

        const prstGeom = String(spPr?.['a:prstGeom']?.['@_prst'] || 'rect');
        if ((fillStr !== 'none' || strokeW > 0) && w > 0.5 && h > 0.5) {
          if (prstGeom === 'ellipse') {
            svgElements.push(
              `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(w / 2).toFixed(1)}" ry="${(h / 2).toFixed(1)}" fill="${fillStr}" fill-opacity="${fillOpacity}" stroke="${strokeStr}" stroke-width="${strokeW.toFixed(1)}"${rotAttr} />`
            );
          } else if (prstGeom === 'line' || prstGeom === 'straightConnector1') {
            svgElements.push(
              `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + w).toFixed(1)}" y2="${(y + h).toFixed(1)}" stroke="${strokeStr !== 'none' ? strokeStr : '#94A3B8'}" stroke-width="${Math.max(2, strokeW).toFixed(1)}"${rotAttr} />`
            );
          } else {
            const rx = prstGeom === 'roundRect' ? Math.min(w, h) * 0.12 : 0;
            svgElements.push(
              `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}" fill="${fillStr}" fill-opacity="${fillOpacity}" stroke="${strokeStr}" stroke-width="${strokeW.toFixed(1)}"${rotAttr} />`
            );
          }
        }

        // Render text paragraphs inside p:txBody
        const txBody = sp?.['p:txBody'];
        if (txBody) {
          const phType = String(sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'] || '');
          const defaultPt =
            phType === 'ctrTitle' || phType === 'title' ? 42 : phType === 'subTitle' ? 24 : 20;
          const bodyPr = txBody?.['a:bodyPr'];
          const anchor = String(bodyPr?.['@_anchor'] || (phType === 'ctrTitle' ? 'ctr' : 't'));
          const padL = toSize(Number(bodyPr?.['@_lIns'] ?? 91440));
          const padR = toSize(Number(bodyPr?.['@_rIns'] ?? 91440));
          const padT = toSize(Number(bodyPr?.['@_tIns'] ?? 45720));
          const innerW = Math.max(40, w - padL - padR);

          const paras = asArray(txBody['a:p']);
          interface RenderLine {
            text: string;
            fontSize: number;
            fontWeight: string;
            fontStyle: string;
            fontFamily: string;
            color: string;
            align: 'l' | 'ctr' | 'r';
          }
          const renderedLines: RenderLine[] = [];

          for (const p of paras) {
            const pPr = p?.['a:pPr'];
            const algnRaw = String(pPr?.['@_algn'] || (phType === 'ctrTitle' || phType === 'subTitle' ? 'ctr' : 'l'));
            const align: 'l' | 'ctr' | 'r' =
              algnRaw === 'ctr' ? 'ctr' : algnRaw === 'r' ? 'r' : 'l';
            const bulletChar = pPr?.['a:buChar']?.['@_char'] ? `${pPr['a:buChar']['@_char']} ` : '';

            const runs = asArray(p?.['a:r']);
            const plainParagraph =
              bulletChar +
              runs
                .map((r: any) => extractRunText(r))
                .join('');

            if (!plainParagraph.trim()) {
              renderedLines.push({
                text: '',
                fontSize: defaultPt * fontScale,
                fontWeight: '400',
                fontStyle: 'normal',
                fontFamily: mapFontFamily(),
                color: '#111827',
                align,
              });
              continue;
            }

            extractedTexts.push(plainParagraph.trim());
            if (!slideDetectedTitle && (phType === 'ctrTitle' || phType === 'title' || renderedLines.length === 0)) {
              slideDetectedTitle = plainParagraph.trim().slice(0, 120);
            }

            const firstRun = runs[0]?.['a:rPr'] || pPr?.['a:defRPr'] || {};
            const szHundredths = Number(firstRun?.['@_sz'] ?? defaultPt * 100);
            const fontPx = Math.max(14, (szHundredths / 100) * fontScale * 1.12);
            const isBold = firstRun?.['@_b'] === '1' || firstRun?.['@_b'] === 1 || phType === 'ctrTitle' || phType === 'title';
            const isItalic = firstRun?.['@_i'] === '1' || firstRun?.['@_i'] === 1;
            const fontFace = mapFontFamily(firstRun?.['a:latin']?.['@_typeface']);
            const textColor =
              resolveColorNode(firstRun?.['a:solidFill'], themeColors)?.color ||
              themeColors.dk1 ||
              '#111827';

            const wrapped = wrapLines(plainParagraph, innerW, fontPx);
            for (const line of wrapped) {
              renderedLines.push({
                text: line,
                fontSize: fontPx,
                fontWeight: isBold ? '700' : '400',
                fontStyle: isItalic ? 'italic' : 'normal',
                fontFamily: fontFace,
                color: textColor,
                align,
              });
            }
          }

          if (renderedLines.some((l) => l.text.trim().length > 0)) {
            const totalTextH = renderedLines.reduce((sum, l) => sum + l.fontSize * 1.25, 0);
            let curY =
              anchor === 'ctr'
                ? y + Math.max(padT, (h - totalTextH) / 2)
                : anchor === 'b'
                ? y + Math.max(padT, h - totalTextH - padT)
                : y + padT;

            for (const line of renderedLines) {
              curY += line.fontSize * 1.05;
              if (line.text) {
                const textAnchor =
                  line.align === 'ctr' ? 'middle' : line.align === 'r' ? 'end' : 'start';
                const tx =
                  line.align === 'ctr'
                    ? x + w / 2
                    : line.align === 'r'
                    ? x + w - padR
                    : x + padL;
                svgElements.push(
                  `<text x="${tx.toFixed(1)}" y="${curY.toFixed(1)}" text-anchor="${textAnchor}" font-family="${escapeXml(line.fontFamily)}" font-size="${line.fontSize.toFixed(1)}" font-weight="${line.fontWeight}" font-style="${line.fontStyle}" fill="${line.color}"${rotAttr}>${escapeXml(line.text)}</text>`
                );
              }
              curY += line.fontSize * 0.2;
            }
          }
        }
      }
    };

    for (const item of treeItems) {
      await renderShapeTreeItem(item);
    }

    const defaultBg = `<rect x="0" y="0" width="${TARGET_W}" height="${TARGET_H}" fill="#FFFFFF" />`;
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${TARGET_W}" height="${TARGET_H}" viewBox="0 0 ${TARGET_W} ${TARGET_H}">
  <defs>${svgDefs.join('\n')}</defs>
  <rect x="0" y="0" width="${TARGET_W}" height="${TARGET_H}" fill="#000000" />
  ${bgSvg ? bgSvg.body : defaultBg}
  ${svgElements.join('\n')}
</svg>`;

    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: TARGET_W },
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
      title: slideDetectedTitle || `Diapositiva ${sIdx + 1}`,
      body: '',
      notes: notesText,
      background_url: url,
      layout_type: 'image',
      render_mode: 'image_slide',
      slide_image_url: url,
      canvas_json: '',
    });
  }

  return {
    title: baseTitle,
    description: `Importado desde PowerPoint (${slides.length} diapositivas)`,
    sourceFormat: 'pptx',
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
    // Check if LibreOffice/soffice is available on the host
    const hasSoffice = (await resolveCommandExists('soffice')) || (await resolveCommandExists('libreoffice'));
    if (hasSoffice) {
      const cmd = (await resolveCommandExists('soffice')) ? 'soffice' : 'libreoffice';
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
          return importPdfSlides(pdfBuf, filename);
        }
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }

    throw new Error(
      'Este archivo usa el formato binario antiguo .ppt (97-2003). Para convertir cada lámina en imagen fiel sin pérdida de diseño, guárdalo desde PowerPoint como .pptx o .pdf y vuelve a importarlo.'
    );
  }

  throw new Error('Formato no soportado. Usa archivos .pdf, .pptx o .ppt.');
}
