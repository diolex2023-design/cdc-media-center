import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import {
  TARGET_SLIDE_H,
  TARGET_SLIDE_W,
  type RenderedPresentationSvg,
  type RenderedSlideSvg,
  bytesToBase64,
  escapeXml,
  extractBaseTitle,
  guessImageMime,
  isHexColorDark,
  mapSlideFontFamily,
  wrapSlideTextLines,
} from './presentationSvgUtils';

const MAX_ZIP_ENTRIES = 2500;
const MAX_DECOMPRESSED_BYTES = 180 * 1024 * 1024;
const MAX_PPTX_SLIDES = 150;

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

type ThemeColors = Record<string, string>;

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function posixNormalize(p: string): string {
  const parts = p.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else {
        stack.push('..');
      }
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function posixDirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(0, idx) : '';
}

function posixBasename(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(idx + 1) : p;
}

function resolveZipRelativePath(baseFilePath: string, target: string): string {
  if (!target) return '';
  if (target.startsWith('/')) {
    const clean = posixNormalize(target.replace(/^\/+/, ''));
    return clean.startsWith('..') ? '' : clean;
  }
  const baseDir = posixDirname(baseFilePath);
  const clean = posixNormalize(baseDir ? `${baseDir}/${target}` : target);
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
  const dir = posixDirname(partPath);
  const base = posixBasename(partPath);
  const relsPath = dir ? `${dir}/_rels/${base}.rels` : `_rels/${base}.rels`;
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
  const lower = zipPath.toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'].some((ext) => lower.endsWith(ext))) {
    return null;
  }
  try {
    const bytes = await f.async('uint8array');
    if (bytes.length > 25 * 1024 * 1024) return null;
    const mime = guessImageMime(zipPath);
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  } catch {
    return null;
  }
}

function extractRunText(run: any): string {
  const t = run?.['a:t'];
  if (typeof t === 'string' || typeof t === 'number') return String(t);
  if (t && typeof t === 'object' && (typeof t['#text'] === 'string' || typeof t['#text'] === 'number')) {
    return String(t['#text']);
  }
  return '';
}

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
    const val = String(node?.['@_val'] || '000000')
      .replace(/[^0-9A-Fa-f]/g, '')
      .slice(0, 6)
      .padEnd(6, '0');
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
  if (fillNode['a:sysClr']?.['@_lastClr']) {
    const val = String(fillNode['a:sysClr']['@_lastClr'])
      .replace(/[^0-9A-Fa-f]/g, '')
      .slice(0, 6)
      .padEnd(6, '0');
    return applyColorTransforms(`#${val}`, fillNode['a:sysClr']);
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

async function parseThemeData(zip: JSZip): Promise<{
  colors: ThemeColors;
  majorFont?: string;
  minorFont?: string;
}> {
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
  let majorFont: string | undefined;
  let minorFont: string | undefined;

  const themeFile = zip.file('ppt/theme/theme1.xml');
  if (!themeFile) return { colors: defaults };
  try {
    const xml = await themeFile.async('text');
    const parsed = objParser.parse(xml);
    const themeElements = parsed?.['a:theme']?.['a:themeElements'];
    const clrScheme = themeElements?.['a:clrScheme'];
    if (clrScheme) {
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
    }
    const fontScheme = themeElements?.['a:fontScheme'];
    majorFont = fontScheme?.['a:majorFont']?.['a:latin']?.['@_typeface'];
    minorFont = fontScheme?.['a:minorFont']?.['a:latin']?.['@_typeface'];
  } catch {
    // keep defaults
  }
  return { colors: defaults, majorFont, minorFont };
}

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
  gradCounter: { n: number },
  box: { x: number; y: number; w: number; h: number }
): Promise<{ defs: string[]; body: string; baseColorHex?: string } | null> {
  const cSld =
    partObj?.['p:sld']?.['p:cSld'] ||
    partObj?.['p:sldLayout']?.['p:cSld'] ||
    partObj?.['p:sldMaster']?.['p:cSld'];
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
          body: `<image href="${dataUri}" x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" preserveAspectRatio="xMidYMid slice" />`,
          baseColorHex: '#0F172A',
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
        let firstHex = '#0B0F17';
        const stopTags = stops
          .map((gs: any, idx: number) => {
            const pos = Math.max(0, Math.min(100, Number(gs?.['@_pos'] ?? 0) / 1000));
            const col = resolveColorNode(gs, themeColors) || { color: '#0B0F17', opacity: 1 };
            if (idx === 0) firstHex = col.color;
            return `<stop offset="${pos}%" stop-color="${col.color}" stop-opacity="${col.opacity}" />`;
          })
          .join('');
        return {
          defs: [
            `<linearGradient id="${gid}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">${stopTags}</linearGradient>`,
          ],
          body: `<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" fill="url(#${gid})" />`,
          baseColorHex: firstHex,
        };
      }
    }
    if (pr['a:solidFill'] || pr['a:srgbClr'] || pr['a:schemeClr']) {
      const col = resolveColorNode(pr['a:solidFill'] || pr, themeColors);
      if (col) {
        return {
          defs: [],
          body: `<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" fill="${col.color}" fill-opacity="${col.opacity}" />`,
          baseColorHex: col.color,
        };
      }
    }
  }

  if (bg['p:bgRef']) {
    const col = resolveColorNode(bg['p:bgRef'], themeColors);
    if (col) {
      return {
        defs: [],
        body: `<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" fill="${col.color}" fill-opacity="${col.opacity}" />`,
        baseColorHex: col.color,
      };
    }
  }
  return null;
}

export async function renderPptxToSvgSlides(
  bytes: Uint8Array,
  filename: string,
  onProgress?: (current: number, total: number) => void
): Promise<RenderedPresentationSvg> {
  const zip = await JSZip.loadAsync(bytes);
  assertSafeZipArchive(zip);
  const presFile = zip.file('ppt/presentation.xml');
  if (!presFile) {
    throw new Error('El archivo PPTX no contiene estructura válida de PowerPoint.');
  }

  const presXml = await presFile.async('text');
  const presObj = objParser.parse(presXml);
  const presRels = await readRelsMap(zip, 'ppt/presentation.xml');
  const { colors: themeColors, majorFont, minorFont } = await parseThemeData(zip);

  const sldSz = presObj?.['p:presentation']?.['p:sldSz'];
  const emuW = Number(sldSz?.['@_cx'] ?? 12192000) || 12192000;
  const emuH = Number(sldSz?.['@_cy'] ?? 6858000) || 6858000;
  const aspectRatio: '16:9' | '4:3' = emuW / emuH < 1.5 ? '4:3' : '16:9';

  const fitScale = Math.min(TARGET_SLIDE_W / emuW, TARGET_SLIDE_H / emuH);
  const offsetX = (TARGET_SLIDE_W - emuW * fitScale) / 2;
  const offsetY = (TARGET_SLIDE_H - emuH * fitScale) / 2;
  const toX = (emu: number) => offsetX + emu * fitScale;
  const toY = (emu: number) => offsetY + emu * fitScale;
  const toSize = (emu: number) => emu * fitScale;
  const fontScale = (emuW * fitScale) / 960;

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
    zip.forEach((p) => {
      if (/^ppt\/slides\/slide\d+\.xml$/i.test(p)) slidePaths.push(p);
    });
    slidePaths.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  if (slidePaths.length === 0) {
    throw new Error('No se encontraron diapositivas dentro del archivo PPTX.');
  }

  const cappedSlidePaths = slidePaths.slice(0, MAX_PPTX_SLIDES);
  const baseTitle = extractBaseTitle(filename, 'Presentación PowerPoint');
  const slides: RenderedSlideSvg[] = [];
  const gradCounter = { n: 0 };
  const slideBox = {
    x: offsetX,
    y: offsetY,
    w: emuW * fitScale,
    h: emuH * fitScale,
  };

  for (let sIdx = 0; sIdx < cappedSlidePaths.length; sIdx++) {
    onProgress?.(sIdx + 1, cappedSlidePaths.length);
    const slidePath = cappedSlidePaths[sIdx];
    const slideXml = await zip.file(slidePath)!.async('text');
    const slideObj = objParser.parse(slideXml);
    const slideOrdered = orderedParser.parse(slideXml);
    const slideRels = await readRelsMap(zip, slidePath);

    let layoutPart: { obj: any; ordered: any[]; rels: Map<string, { type: string; target: string }> } | null = null;
    let masterPart: { obj: any; ordered: any[]; rels: Map<string, { type: string; target: string }> } | null = null;

    for (const rel of slideRels.values()) {
      if (rel.type.endsWith('/slideLayout') && zip.file(rel.target)) {
        const layoutXml = await zip.file(rel.target)!.async('text');
        const layoutRels = await readRelsMap(zip, rel.target);
        layoutPart = {
          obj: objParser.parse(layoutXml),
          ordered: orderedParser.parse(layoutXml),
          rels: layoutRels,
        };
        for (const lRel of layoutRels.values()) {
          if (lRel.type.endsWith('/slideMaster') && zip.file(lRel.target)) {
            const masterXml = await zip.file(lRel.target)!.async('text');
            masterPart = {
              obj: objParser.parse(masterXml),
              ordered: orderedParser.parse(masterXml),
              rels: await readRelsMap(zip, lRel.target),
            };
            break;
          }
        }
        break;
      }
    }

    let bgSvg = await resolveBackgroundSvg(slideObj, slideRels, zip, themeColors, gradCounter, slideBox);
    if (!bgSvg && layoutPart) {
      bgSvg = await resolveBackgroundSvg(layoutPart.obj, layoutPart.rels, zip, themeColors, gradCounter, slideBox);
    }
    if (!bgSvg && masterPart) {
      bgSvg = await resolveBackgroundSvg(masterPart.obj, masterPart.rels, zip, themeColors, gradCounter, slideBox);
    }

    const darkBackgroundFallback = isHexColorDark(bgSvg?.baseColorHex);
    const showMasterSpSlide = slideObj?.['p:sld']?.['@_showMasterSp'] !== '0';
    const showMasterSpLayout = layoutPart?.obj?.['p:sldLayout']?.['@_showMasterSp'] !== '0';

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
              const runs = asArray(p?.['a:r'])
                .map((r: any) => extractRunText(r))
                .join('');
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

    const renderShapeTreeItem = async (
      node: any,
      partRels: Map<string, { type: string; target: string }>,
      options: { skipPlaceholders?: boolean; collectText?: boolean } = {},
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
          await renderShapeTreeItem(child, partRels, options, ox, oy, sx, sy);
        }
        return;
      }

      if (tag === 'p:pic') {
        const pic = orderedToObj([node])['p:pic'];
        if (options.skipPlaceholders && pic?.['p:nvPicPr']?.['p:nvPr']?.['p:ph']) return;
        const xfrm = pic?.['p:spPr']?.['a:xfrm'];
        const x = toX(groupOffsetX + Number(xfrm?.['a:off']?.['@_x'] ?? 0) * groupScaleX);
        const y = toY(groupOffsetY + Number(xfrm?.['a:off']?.['@_y'] ?? 0) * groupScaleY);
        const w = toSize(Number(xfrm?.['a:ext']?.['@_cx'] ?? 0) * groupScaleX);
        const h = toSize(Number(xfrm?.['a:ext']?.['@_cy'] ?? 0) * groupScaleY);
        const rot = Number(xfrm?.['@_rot'] ?? 0) / 60000;
        const rId = String(pic?.['p:blipFill']?.['a:blip']?.['@_r:embed'] || '');
        const rel = partRels.get(rId);
        const dataUri = rel ? await readZipImageDataUri(zip, rel.target) : null;
        if (dataUri && w > 1 && h > 1) {
          const cx = x + w / 2;
          const cy = y + h / 2;
          const transformAttr = rot
            ? ` transform="rotate(${rot.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"`
            : '';
          svgElements.push(
            `<image href="${dataUri}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" preserveAspectRatio="none"${transformAttr} />`
          );
        }
        return;
      }

      if (tag === 'p:graphicFrame') {
        const gf = orderedToObj([node])['p:graphicFrame'];
        if (options.skipPlaceholders && gf?.['p:nvGraphicFramePr']?.['p:nvPr']?.['p:ph']) return;
        const xfrm = gf?.['p:xfrm'];
        const x = toX(groupOffsetX + Number(xfrm?.['a:off']?.['@_x'] ?? 0) * groupScaleX);
        const y = toY(groupOffsetY + Number(xfrm?.['a:off']?.['@_y'] ?? 0) * groupScaleY);
        const w = toSize(Number(xfrm?.['a:ext']?.['@_cx'] ?? 0) * groupScaleX);
        const tbl = gf?.['a:graphic']?.['a:graphicData']?.['a:tbl'];
        if (tbl) {
          const cols = asArray(tbl?.['a:tblGrid']?.['a:gridCol']).map((c: any) =>
            toSize(Number(c?.['@_w'] ?? 0) * groupScaleX)
          );
          const totalGridW = cols.reduce((s, c) => s + c, 0) || w || 800;
          const colWidths = cols.length ? cols.map((c) => (c / totalGridW) * w) : [w];
          const rows = asArray(tbl?.['a:tr']);
          let curY = y;
          for (const row of rows) {
            const rowH = Math.max(38, toSize(Number(row?.['@_h'] ?? 457200) * groupScaleY));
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
                if (options.collectText !== false) extractedTexts.push(txt);
                svgElements.push(
                  `<text x="${(curX + 12).toFixed(1)}" y="${(curY + rowH * 0.62).toFixed(1)}" font-family="${escapeXml(mapSlideFontFamily(minorFont))}" font-size="20" fill="${darkBackgroundFallback && !fill ? '#FFFFFF' : '#111827'}">${escapeXml(txt.slice(0, 80))}</text>`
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
        if (options.skipPlaceholders && sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']) return;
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
        const rotAttr = rot
          ? ` transform="rotate(${rot.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"`
          : '';

        if (spPr?.['a:blipFill']?.['a:blip']?.['@_r:embed'] && w > 1 && h > 1) {
          const rId = String(spPr['a:blipFill']['a:blip']['@_r:embed']);
          const rel = partRels.get(rId);
          const dataUri = rel ? await readZipImageDataUri(zip, rel.target) : null;
          if (dataUri) {
            svgElements.push(
              `<image href="${dataUri}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" preserveAspectRatio="xMidYMid slice"${rotAttr} />`
            );
          }
        }

        let fillStr = 'none';
        let fillOpacity = 1;
        if (spPr?.['a:noFill']) {
          fillStr = 'none';
        } else if (spPr?.['a:solidFill']) {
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
            svgDefs.push(
              `<linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">${stopTags}</linearGradient>`
            );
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

        const shapeFillDark = fillStr !== 'none' && !fillStr.startsWith('url(') ? isHexColorDark(fillStr) : darkBackgroundFallback;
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
          const fontRefColor = resolveColorNode(sp?.['p:style']?.['a:fontRef'], themeColors)?.color;
          const lstLvl1 = txBody?.['a:lstStyle']?.['a:lvl1pPr']?.['a:defRPr'];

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
            const algnRaw = String(
              pPr?.['@_algn'] || (phType === 'ctrTitle' || phType === 'subTitle' ? 'ctr' : 'l')
            );
            const align: 'l' | 'ctr' | 'r' =
              algnRaw === 'ctr' ? 'ctr' : algnRaw === 'r' ? 'r' : 'l';
            const bulletChar = pPr?.['a:buChar']?.['@_char'] ? `${pPr['a:buChar']['@_char']} ` : '';

            const runs = asArray(p?.['a:r']);
            const fields = asArray(p?.['a:fld']);
            const runText = [...runs, ...fields].map((r: any) => extractRunText(r)).join('');
            const plainParagraph = bulletChar + runText;

            if (!plainParagraph.trim()) {
              renderedLines.push({
                text: '',
                fontSize: defaultPt * fontScale,
                fontWeight: '400',
                fontStyle: 'normal',
                fontFamily: mapSlideFontFamily(minorFont),
                color: shapeFillDark ? '#FFFFFF' : '#111827',
                align,
              });
              continue;
            }

            if (options.collectText !== false) {
              extractedTexts.push(plainParagraph.trim());
              if (!slideDetectedTitle && (phType === 'ctrTitle' || phType === 'title' || renderedLines.length === 0)) {
                slideDetectedTitle = plainParagraph.trim().slice(0, 120);
              }
            }

            const firstRun = runs[0]?.['a:rPr'] || pPr?.['a:defRPr'] || lstLvl1 || {};
            const szHundredths = Number(firstRun?.['@_sz'] ?? lstLvl1?.['@_sz'] ?? defaultPt * 100);
            const fontPx = Math.max(14, (szHundredths / 100) * fontScale * 1.12);
            const isBold =
              firstRun?.['@_b'] === '1' ||
              firstRun?.['@_b'] === 1 ||
              phType === 'ctrTitle' ||
              phType === 'title';
            const isItalic = firstRun?.['@_i'] === '1' || firstRun?.['@_i'] === 1;
            const rawFace =
              firstRun?.['a:latin']?.['@_typeface'] ||
              (phType === 'ctrTitle' || phType === 'title' ? majorFont : minorFont);
            const fontFace = mapSlideFontFamily(rawFace);
            const explicitColor =
              resolveColorNode(firstRun?.['a:solidFill'], themeColors)?.color ||
              resolveColorNode(lstLvl1?.['a:solidFill'], themeColors)?.color ||
              fontRefColor;
            const textColor =
              explicitColor ||
              (shapeFillDark ? themeColors.lt1 || '#FFFFFF' : themeColors.dk1 || '#111827');

            const wrapped = wrapSlideTextLines(plainParagraph, innerW, fontPx);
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

    if (showMasterSpSlide && showMasterSpLayout && masterPart) {
      const mSld = oFind(masterPart.ordered, 'p:sldMaster');
      const mcSld = mSld ? oFind(oChildren(mSld), 'p:cSld') : undefined;
      const mTree = mcSld ? oFind(oChildren(mcSld), 'p:spTree') : undefined;
      for (const item of mTree ? oChildren(mTree) : []) {
        await renderShapeTreeItem(item, masterPart.rels, { skipPlaceholders: true, collectText: false });
      }
    }

    if (showMasterSpSlide && layoutPart) {
      const lSld = oFind(layoutPart.ordered, 'p:sldLayout');
      const lcSld = lSld ? oFind(oChildren(lSld), 'p:cSld') : undefined;
      const lTree = lcSld ? oFind(oChildren(lcSld), 'p:spTree') : undefined;
      for (const item of lTree ? oChildren(lTree) : []) {
        await renderShapeTreeItem(item, layoutPart.rels, { skipPlaceholders: true, collectText: false });
      }
    }

    const pSldNode = oFind(slideOrdered, 'p:sld');
    const cSldNode = pSldNode ? oFind(oChildren(pSldNode), 'p:cSld') : undefined;
    const spTreeNode = cSldNode ? oFind(oChildren(cSldNode), 'p:spTree') : undefined;
    const treeItems = spTreeNode ? oChildren(spTreeNode) : [];

    for (const item of treeItems) {
      await renderShapeTreeItem(item, slideRels, { skipPlaceholders: false, collectText: true });
    }

    const defaultBg = `<rect x="${slideBox.x.toFixed(1)}" y="${slideBox.y.toFixed(1)}" width="${slideBox.w.toFixed(1)}" height="${slideBox.h.toFixed(1)}" fill="#FFFFFF" />`;
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${TARGET_SLIDE_W}" height="${TARGET_SLIDE_H}" viewBox="0 0 ${TARGET_SLIDE_W} ${TARGET_SLIDE_H}">
  <defs>${svgDefs.join('\n')}</defs>
  <rect x="0" y="0" width="${TARGET_SLIDE_W}" height="${TARGET_SLIDE_H}" fill="#000000" />
  ${bgSvg ? bgSvg.body : defaultBg}
  ${svgElements.join('\n')}
</svg>`;

    slides.push({
      title: slideDetectedTitle || `Diapositiva ${sIdx + 1}`,
      body: extractedTexts.join('\n').slice(0, 8000),
      notes: notesText,
      svg,
      aspectRatio,
      width: TARGET_SLIDE_W,
      height: TARGET_SLIDE_H,
    });
  }

  return {
    title: baseTitle,
    description: `Importado desde PowerPoint (${slides.length} diapositivas)`,
    sourceFormat: 'pptx',
    aspectRatio,
    slides,
  };
}
