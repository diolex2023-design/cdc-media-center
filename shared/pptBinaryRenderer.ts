import * as CFB from 'cfb';
import {
  TARGET_SLIDE_H,
  TARGET_SLIDE_W,
  type RenderedPresentationSvg,
  type RenderedSlideSvg,
  bytesToBase64,
  escapeXml,
  extractBaseTitle,
  isHexColorDark,
  mapSlideFontFamily,
  wrapSlideTextLines,
} from './presentationSvgUtils';

const MAX_PPT_SLIDES = 150;

// MS-PPT Record Types
const RT_DOCUMENT = 1000;
const RT_DOCUMENT_ATOM = 1001;
const RT_SLIDE = 1006;
const RT_SLIDE_ATOM = 1007;
const RT_NOTES = 1008;
const RT_NOTES_ATOM = 1009;
const RT_SLIDE_PERSIST_ATOM = 1011;
const RT_DRAWING_GROUP = 1035;
const RT_DRAWING = 1036;
const RT_COLOR_SCHEME_ATOM = 2032;
const RT_TEXT_HEADER_ATOM = 3999;
const RT_TEXT_CHARS_ATOM = 4000;
const RT_STYLE_TEXT_PROP_ATOM = 4001;
const RT_TEXT_BYTES_ATOM = 4008;
const RT_SLIDE_LIST_WITH_TEXT = 4080;
const RT_USER_EDIT_ATOM = 4085;
const RT_CURRENT_USER_ATOM = 4086;
const RT_PERSIST_DIRECTORY_ATOM = 6002;

// Escher (OfficeArt) Record Types
const OA_DGG_CONTAINER = 0xf000;
const OA_BSTORE_CONTAINER = 0xf001;
const OA_DG_CONTAINER = 0xf002;
const OA_SPGR_CONTAINER = 0xf003;
const OA_SP_CONTAINER = 0xf004;
const OA_FBSE = 0xf007;
const OA_SP = 0xf00a;
const OA_OPT = 0xf00b;
const OA_CLIENT_TEXTBOX = 0xf00d;
const OA_CLIENT_ANCHOR = 0xf010;
const OA_TERTIARY_OPT = 0xf122;

const OA_BLIP_JPEG1 = 0xf01d;
const OA_BLIP_JPEG2 = 0xf02a;
const OA_BLIP_PNG = 0xf01e;
const OA_BLIP_DIB = 0xf01f;
const OA_BLIP_TIFF = 0xf029;

interface RawRecord {
  recVer: number;
  recInst: number;
  recType: number;
  recLen: number;
  offset: number;
  payloadStart: number;
  payloadEnd: number;
}

interface ParsedTextBlock {
  textType: number; // 0=title, 1=body, 2=notes, 4=other, 5=centerBody, 6=centerTitle, 7=halfBody, 8=quarterBody
  text: string;
  align: 'l' | 'ctr' | 'r';
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
}

function toUint8Array(blob: CFB.CFB$Blob): Uint8Array {
  if (blob instanceof Uint8Array) return blob;
  return new Uint8Array(blob);
}

function findEntryCaseInsensitive(container: CFB.CFB$Container, targetName: string): CFB.CFB$Entry | null {
  const direct = CFB.find(container, `/${targetName}`) || CFB.find(container, targetName);
  if (direct && direct.content) return direct;
  const cleanTarget = targetName.replace(/^\/+/, '').toLowerCase();
  for (let i = 0; i < container.FullPaths.length; i++) {
    const fp = String(container.FullPaths[i] || '').toLowerCase();
    const base = fp.split('/').filter(Boolean).pop() || '';
    if (base === cleanTarget) {
      return container.FileIndex[i] || null;
    }
  }
  return null;
}

function readRecordHeader(bytes: Uint8Array, dv: DataView, offset: number): RawRecord | null {
  if (offset < 0 || offset + 8 > bytes.length) return null;
  const verInst = dv.getUint16(offset, true);
  const recType = dv.getUint16(offset + 2, true);
  const recLen = dv.getUint32(offset + 4, true);
  const payloadStart = offset + 8;
  const payloadEnd = Math.min(bytes.length, payloadStart + recLen);
  return {
    recVer: verInst & 0x0f,
    recInst: (verInst >> 4) & 0x0fff,
    recType,
    recLen,
    offset,
    payloadStart,
    payloadEnd,
  };
}

function iterateRecords(bytes: Uint8Array, dv: DataView, start: number, end: number): RawRecord[] {
  const list: RawRecord[] = [];
  let cursor = start;
  const safeEnd = Math.min(bytes.length, end);
  while (cursor + 8 <= safeEnd) {
    const rec = readRecordHeader(bytes, dv, cursor);
    if (!rec) break;
    list.push(rec);
    if (rec.payloadEnd <= cursor) break;
    cursor = rec.payloadEnd;
  }
  return list;
}

function rgbxToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')}`;
}

function decodeOfficeColor(raw: number, schemeColors: string[]): string | null {
  const flag = (raw >>> 24) & 0xff;
  if (flag === 0xfe || flag === 0xff) {
    // 0xFE = sRGB in some contexts, 0xFF = nil/undefined in ColorIndexStruct
    if (flag === 0xff) return null;
  }
  if (flag === 0x08) {
    // Scheme color index
    const idx = raw & 0xff;
    return schemeColors[idx] || schemeColors[1] || '#111827';
  }
  const r = raw & 0xff;
  const g = (raw >> 8) & 0xff;
  const b = (raw >> 16) & 0xff;
  return rgbxToHex(r, g, b);
}

function decodeUtf16Le(bytes: Uint8Array, start: number, end: number): string {
  const chars: string[] = [];
  for (let i = start; i + 1 < end; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (code === 0x0d || code === 0x0b) {
      chars.push('\n');
    } else if (code >= 0x20 || code === 0x09) {
      chars.push(String.fromCharCode(code));
    }
  }
  return chars.join('');
}

function decodeCp1252(bytes: Uint8Array, start: number, end: number): string {
  const chars: string[] = [];
  for (let i = start; i < end; i++) {
    const code = bytes[i];
    if (code === 0x0d || code === 0x0b) {
      chars.push('\n');
    } else if (code >= 0x20 || code === 0x09) {
      chars.push(String.fromCharCode(code));
    }
  }
  return chars.join('');
}

function parsePicturesStream(picBytes: Uint8Array): {
  byOffset: Map<number, string>;
  ordered: string[];
} {
  const byOffset = new Map<number, string>();
  const ordered: string[] = [];
  if (picBytes.length < 8) return { byOffset, ordered };

  const dv = new DataView(picBytes.buffer, picBytes.byteOffset, picBytes.byteLength);
  let cursor = 0;

  while (cursor + 8 <= picBytes.length) {
    const rec = readRecordHeader(picBytes, dv, cursor);
    if (!rec || rec.recLen <= 0) break;

    let dataUri: string | null = null;
    const searchLimit = Math.min(rec.payloadEnd, rec.payloadStart + 80);

    if (rec.recType === OA_BLIP_PNG) {
      let imgStart = -1;
      for (let i = rec.payloadStart; i + 4 <= searchLimit; i++) {
        if (
          picBytes[i] === 0x89 &&
          picBytes[i + 1] === 0x50 &&
          picBytes[i + 2] === 0x4e &&
          picBytes[i + 3] === 0x47
        ) {
          imgStart = i;
          break;
        }
      }
      if (imgStart >= 0 && rec.payloadEnd > imgStart) {
        dataUri = `data:image/png;base64,${bytesToBase64(picBytes.subarray(imgStart, rec.payloadEnd))}`;
      }
    } else if (rec.recType === OA_BLIP_JPEG1 || rec.recType === OA_BLIP_JPEG2) {
      let imgStart = -1;
      for (let i = rec.payloadStart; i + 3 <= searchLimit; i++) {
        if (picBytes[i] === 0xff && picBytes[i + 1] === 0xd8 && picBytes[i + 2] === 0xff) {
          imgStart = i;
          break;
        }
      }
      if (imgStart >= 0 && rec.payloadEnd > imgStart) {
        dataUri = `data:image/jpeg;base64,${bytesToBase64(picBytes.subarray(imgStart, rec.payloadEnd))}`;
      }
    } else if (rec.recType === OA_BLIP_DIB) {
      // DIB inside Pictures has 17 or 33 byte UID header before BITMAPINFOHEADER (size 40 = 0x28 0x00 0x00 0x00)
      let dibStart = -1;
      for (let i = rec.payloadStart; i + 4 <= searchLimit; i++) {
        if (
          picBytes[i] === 0x28 &&
          picBytes[i + 1] === 0x00 &&
          picBytes[i + 2] === 0x00 &&
          picBytes[i + 3] === 0x00
        ) {
          dibStart = i;
          break;
        }
      }
      if (dibStart >= 0 && rec.payloadEnd > dibStart + 40) {
        const dibBody = picBytes.subarray(dibStart, rec.payloadEnd);
        const bmp = new Uint8Array(14 + dibBody.length);
        const bdv = new DataView(bmp.buffer);
        bmp[0] = 0x42; // 'B'
        bmp[1] = 0x4d; // 'M'
        bdv.setUint32(2, bmp.length, true);
        const bpp = new DataView(dibBody.buffer, dibBody.byteOffset, dibBody.byteLength).getUint16(14, true);
        const clrUsed = new DataView(dibBody.buffer, dibBody.byteOffset, dibBody.byteLength).getUint32(32, true);
        const paletteColors = bpp <= 8 ? (clrUsed || 1 << bpp) : 0;
        bdv.setUint32(10, 14 + 40 + paletteColors * 4, true);
        bmp.set(dibBody, 14);
        dataUri = `data:image/bmp;base64,${bytesToBase64(bmp)}`;
      }
    } else if (rec.recType === OA_BLIP_TIFF) {
      const hdrOffset = rec.payloadStart + 17;
      if (rec.payloadEnd > hdrOffset + 8) {
        dataUri = `data:image/tiff;base64,${bytesToBase64(picBytes.subarray(hdrOffset, rec.payloadEnd))}`;
      }
    }

    if (dataUri) {
      byOffset.set(cursor, dataUri);
      ordered.push(dataUri);
    }
    cursor = rec.payloadEnd;
  }

  return { byOffset, ordered };
}

function parseStyleTextPropFirstRun(
  bytes: Uint8Array,
  dv: DataView,
  rec: RawRecord,
  textLenWithNull: number,
  schemeColors: string[]
): {
  align?: 'l' | 'ctr' | 'r';
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
} {
  let pos = rec.payloadStart;
  const end = rec.payloadEnd;
  if (pos + 8 > end) return {};

  // TextPFRun(s)
  let covered = 0;
  let align: 'l' | 'ctr' | 'r' | undefined;
  while (covered < textLenWithNull && pos + 8 <= end) {
    const count = dv.getUint32(pos, true);
    pos += 4;
    if (pos + 4 > end) break;
    const mask = dv.getUint32(pos, true);
    pos += 4;
    // ParagraphMask bits in MS-PPT order:
    if (mask & 0x000f) pos += 2; // hasBullet/bulletFlags
    if (mask & 0x0080) pos += 2; // bulletChar
    if (mask & 0x0010) pos += 2; // bulletFontRef
    if (mask & 0x0040) pos += 2; // bulletSize
    if (mask & 0x0020) pos += 4; // bulletColor
    if (mask & 0x0800) {
      // textAlignment
      if (pos + 2 <= end) {
        const alg = dv.getUint16(pos, true);
        if (align === undefined) {
          align = alg === 1 ? 'ctr' : alg === 2 ? 'r' : 'l';
        }
      }
      pos += 2;
    }
    if (mask & 0x1000) pos += 2; // lineSpacing
    if (mask & 0x2000) pos += 2; // spaceBefore
    if (mask & 0x4000) pos += 2; // spaceAfter
    if (mask & 0x0100) pos += 2; // leftMargin
    if (mask & 0x0400) pos += 2; // indent
    if (mask & 0x8000) pos += 2; // defaultTabSize
    if (mask & 0x100000) {
      if (pos + 2 <= end) {
        const tabCnt = dv.getUint16(pos, true);
        pos += 2 + tabCnt * 4;
      }
    }
    if (mask & 0x10000) pos += 2; // fontAlign
    if (mask & 0xE0000) pos += 2; // wrapFlags
    if (mask & 0x200000) pos += 2; // textDirection
    covered += Math.max(1, count);
  }

  // TextCFRun(s)
  let fontSizePt: number | undefined;
  let bold: boolean | undefined;
  let italic: boolean | undefined;
  let color: string | undefined;

  if (pos + 8 <= end) {
    pos += 4; // count
    const mask = dv.getUint32(pos, true);
    pos += 4;
    if (mask & 0xffff && pos + 2 <= end) {
      // CFStyle flags in low 16 bits
      const flags = dv.getUint16(pos, true);
      bold = Boolean(flags & 0x0001);
      italic = Boolean(flags & 0x0002);
      pos += 2;
    }
    if (mask & 0x00010000) pos += 2; // fontRef
    if (mask & 0x00200000) pos += 2; // oldEAFontRef
    if (mask & 0x00400000) pos += 2; // ansiFontRef
    if (mask & 0x00800000) pos += 2; // symbolFontRef
    if (mask & 0x00020000) {
      if (pos + 2 <= end) {
        const sz = dv.getUint16(pos, true);
        if (sz >= 6 && sz <= 240) fontSizePt = sz;
      }
      pos += 2;
    }
    if (mask & 0x00040000) {
      if (pos + 4 <= end) {
        const rawColor = dv.getUint32(pos, true);
        color = decodeOfficeColor(rawColor, schemeColors) || undefined;
      }
      pos += 4;
    }
  }

  return { align, fontSizePt, bold, italic, color };
}

function parseTextRecordsFromList(
  bytes: Uint8Array,
  dv: DataView,
  records: RawRecord[],
  schemeColors: string[]
): ParsedTextBlock[] {
  const blocks: ParsedTextBlock[] = [];
  let pendingType = 4;

  for (const rec of records) {
    if (rec.recType === RT_TEXT_HEADER_ATOM && rec.payloadStart + 4 <= rec.payloadEnd) {
      pendingType = dv.getUint32(rec.payloadStart, true);
    } else if (rec.recType === RT_TEXT_CHARS_ATOM || rec.recType === RT_TEXT_BYTES_ATOM) {
      const text =
        rec.recType === RT_TEXT_CHARS_ATOM
          ? decodeUtf16Le(bytes, rec.payloadStart, rec.payloadEnd)
          : decodeCp1252(bytes, rec.payloadStart, rec.payloadEnd);
      const isTitle = pendingType === 0 || pendingType === 6;
      blocks.push({
        textType: pendingType,
        text,
        align: pendingType === 6 || pendingType === 5 ? 'ctr' : 'l',
        fontSizePt: isTitle ? 40 : 22,
        bold: isTitle,
      });
    } else if (rec.recType === RT_STYLE_TEXT_PROP_ATOM && blocks.length > 0) {
      const last = blocks[blocks.length - 1];
      const style = parseStyleTextPropFirstRun(
        bytes,
        dv,
        rec,
        last.text.length + 1,
        schemeColors
      );
      if (style.align) last.align = style.align;
      if (style.fontSizePt) last.fontSizePt = style.fontSizePt;
      if (style.bold !== undefined) last.bold = style.bold;
      if (style.italic !== undefined) last.italic = style.italic;
      if (style.color) last.color = style.color;
    }
  }

  return blocks.filter((b) => b.text.trim().length > 0);
}

function parseOptProperties(bytes: Uint8Array, dv: DataView, rec: RawRecord): Map<number, number> {
  const props = new Map<number, number>();
  const count = rec.recInst;
  let pos = rec.payloadStart;
  for (let i = 0; i < count && pos + 6 <= rec.payloadEnd; i++) {
    const rawId = dv.getUint16(pos, true);
    const val = dv.getUint32(pos + 2, true);
    const propId = rawId & 0x3fff;
    props.set(propId, val);
    pos += 6;
  }
  return props;
}

interface EscherParsedShape {
  isBackground: boolean;
  shapeType: number;
  anchor: { left: number; top: number; right: number; bottom: number } | null;
  fillType: number;
  fillColor: string | null;
  fillBackColor: string | null;
  fillOpacity: number;
  noFill: boolean;
  lineColor: string | null;
  lineWidthPx: number;
  noLine: boolean;
  pib: number | null;
  fillBlip: number | null;
  textBlocks: ParsedTextBlock[];
}

function parseEscherSpContainer(
  bytes: Uint8Array,
  dv: DataView,
  spContainer: RawRecord,
  schemeColors: string[]
): EscherParsedShape {
  const children = iterateRecords(bytes, dv, spContainer.payloadStart, spContainer.payloadEnd);
  let shapeType = 1; // rect
  let flags = 0;
  const props = new Map<number, number>();
  let anchor: { left: number; top: number; right: number; bottom: number } | null = null;
  let textBlocks: ParsedTextBlock[] = [];

  for (const ch of children) {
    if (ch.recType === OA_SP && ch.payloadStart + 8 <= ch.payloadEnd) {
      shapeType = ch.recInst;
      flags = dv.getUint32(ch.payloadStart + 4, true);
    } else if (ch.recType === OA_OPT || ch.recType === OA_TERTIARY_OPT) {
      const pMap = parseOptProperties(bytes, dv, ch);
      pMap.forEach((v, k) => props.set(k, v));
    } else if (ch.recType === OA_CLIENT_ANCHOR) {
      if (ch.recLen >= 16 && ch.payloadStart + 16 <= ch.payloadEnd) {
        const top = dv.getInt32(ch.payloadStart, true);
        const left = dv.getInt32(ch.payloadStart + 4, true);
        const right = dv.getInt32(ch.payloadStart + 8, true);
        const bottom = dv.getInt32(ch.payloadStart + 12, true);
        anchor = { left, top, right, bottom };
      } else if (ch.recLen >= 8 && ch.payloadStart + 8 <= ch.payloadEnd) {
        const top = dv.getInt16(ch.payloadStart, true);
        const left = dv.getInt16(ch.payloadStart + 2, true);
        const right = dv.getInt16(ch.payloadStart + 4, true);
        const bottom = dv.getInt16(ch.payloadStart + 6, true);
        anchor = { left, top, right, bottom };
      }
    } else if (ch.recType === OA_CLIENT_TEXTBOX) {
      const tbRecs = iterateRecords(bytes, dv, ch.payloadStart, ch.payloadEnd);
      textBlocks = parseTextRecordsFromList(bytes, dv, tbRecs, schemeColors);
    }
  }

  const isBackground = Boolean(flags & 0x0400);
  const fillType = props.get(0x0180) ?? 0;
  const fillRaw = props.get(0x0181);
  const fillBackRaw = props.get(0x0183);
  const fillOpRaw = props.get(0x0182);
  const fillHitFlags = props.get(0x01bf) ?? 0;
  const noFill = (fillHitFlags & 0x00100010) === 0x00100000;
  const fillBlip = props.get(0x0186) ?? null;
  const pib = props.get(0x0104) ?? null;

  const lineRaw = props.get(0x01c0);
  const lineWRaw = props.get(0x01cb) ?? 9525;
  const lineFlags = props.get(0x01ff) ?? 0;
  const noLine = (lineFlags & 0x00080008) === 0x00080000;

  return {
    isBackground,
    shapeType,
    anchor,
    fillType,
    fillColor: fillRaw !== undefined ? decodeOfficeColor(fillRaw, schemeColors) : null,
    fillBackColor: fillBackRaw !== undefined ? decodeOfficeColor(fillBackRaw, schemeColors) : null,
    fillOpacity:
      fillOpRaw !== undefined ? Math.max(0, Math.min(1, fillOpRaw / 65536)) : 1,
    noFill,
    lineColor: lineRaw !== undefined ? decodeOfficeColor(lineRaw, schemeColors) : null,
    lineWidthPx: Math.max(1, (lineWRaw / 12700) * 1.5),
    noLine,
    pib,
    fillBlip,
    textBlocks,
  };
}

function collectShapesFromDg(
  bytes: Uint8Array,
  dv: DataView,
  rec: RawRecord,
  schemeColors: string[],
  out: EscherParsedShape[]
): void {
  const children = iterateRecords(bytes, dv, rec.payloadStart, rec.payloadEnd);
  for (const ch of children) {
    if (ch.recType === OA_SP_CONTAINER) {
      out.push(parseEscherSpContainer(bytes, dv, ch, schemeColors));
    } else if (
      ch.recType === OA_DG_CONTAINER ||
      ch.recType === OA_SPGR_CONTAINER ||
      ch.recVer === 0x0f
    ) {
      collectShapesFromDg(bytes, dv, ch, schemeColors, out);
    }
  }
}

export async function renderPptBinaryToSvgSlides(
  bytes: Uint8Array,
  filename: string,
  onProgress?: (current: number, total: number) => void
): Promise<RenderedPresentationSvg> {
  if (bytes.length < 16) {
    throw new Error('El archivo .ppt está vacío o incompleto.');
  }

  let container: CFB.CFB$Container;
  try {
    container = CFB.read(bytes, { type: 'array' });
  } catch {
    throw new Error(
      'No se pudo abrir este archivo .ppt. Verifica que sea un archivo PowerPoint válido.'
    );
  }

  if (
    findEntryCaseInsensitive(container, 'EncryptedPackage') ||
    findEntryCaseInsensitive(container, 'EncryptionInfo')
  ) {
    throw new Error(
      'Este archivo .ppt está protegido con contraseña o cifrado. Quita la contraseña en PowerPoint y vuelve a importarlo.'
    );
  }

  const currentUserEntry = findEntryCaseInsensitive(container, 'Current User');
  if (currentUserEntry && currentUserEntry.content) {
    const cuBytes = toUint8Array(currentUserEntry.content);
    const cuDv = new DataView(cuBytes.buffer, cuBytes.byteOffset, cuBytes.byteLength);
    const cuRec = readRecordHeader(cuBytes, cuDv, 0);
    if (cuRec && cuRec.recType === RT_CURRENT_USER_ATOM && cuRec.payloadStart + 8 <= cuRec.payloadEnd) {
      const headerToken = cuDv.getUint32(cuRec.payloadStart + 4, true);
      if (headerToken === 0xf3d1c4df) {
        throw new Error(
          'Este archivo .ppt está protegido con contraseña. Quita la contraseña en PowerPoint y vuelve a importarlo.'
        );
      }
    }
  }

  const pptEntry = findEntryCaseInsensitive(container, 'PowerPoint Document');
  if (!pptEntry || !pptEntry.content) {
    throw new Error(
      'El archivo .ppt no contiene un flujo PowerPoint Document válido.'
    );
  }
  const pptBytes = toUint8Array(pptEntry.content);
  const dv = new DataView(pptBytes.buffer, pptBytes.byteOffset, pptBytes.byteLength);

  const picturesEntry = findEntryCaseInsensitive(container, 'Pictures');
  const pictures = picturesEntry?.content
    ? parsePicturesStream(toUint8Array(picturesEntry.content))
    : { byOffset: new Map<number, string>(), ordered: [] as string[] };

  // Build persist directory map + collect fallback slides & document
  const topRecords = iterateRecords(pptBytes, dv, 0, pptBytes.length);
  const persistOffsets = new Map<number, number>();
  let lastDocPersistId: number | null = null;
  let lastDocRecord: RawRecord | null = null;
  const fallbackSlideRecords: RawRecord[] = [];

  for (const rec of topRecords) {
    if (rec.recType === RT_PERSIST_DIRECTORY_ATOM) {
      let pos = rec.payloadStart;
      while (pos + 4 <= rec.payloadEnd) {
        const headerWord = dv.getUint32(pos, true);
        pos += 4;
        const basePersistId = headerWord & 0x000fffff;
        const count = (headerWord >>> 20) & 0x0fff;
        for (let i = 0; i < count && pos + 4 <= rec.payloadEnd; i++) {
          const offset = dv.getUint32(pos, true);
          pos += 4;
          persistOffsets.set(basePersistId + i, offset);
        }
      }
    } else if (rec.recType === RT_USER_EDIT_ATOM && rec.payloadStart + 16 <= rec.payloadEnd) {
      const docIdRef = dv.getUint32(rec.payloadStart + 12, true);
      if (docIdRef > 0) lastDocPersistId = docIdRef;
    } else if (rec.recType === RT_DOCUMENT) {
      lastDocRecord = rec;
    } else if (rec.recType === RT_SLIDE) {
      fallbackSlideRecords.push(rec);
    }
  }

  let docRecord: RawRecord | null = null;
  if (lastDocPersistId !== null && persistOffsets.has(lastDocPersistId)) {
    const docOffset = persistOffsets.get(lastDocPersistId)!;
    const candidate = readRecordHeader(pptBytes, dv, docOffset);
    if (candidate && candidate.recType === RT_DOCUMENT) {
      docRecord = candidate;
    }
  }
  if (!docRecord) docRecord = lastDocRecord;

  // Slide size (defaults to 10" x 7.5" in 576/inch master units)
  let slideMasterW = 5760;
  let slideMasterH = 4320;
  const blipList: Array<string | null> = []; // 1-based index -> dataUri (index 0 = blip 1)
  const slideEntries: Array<{ persistIdRef: number; fallbackTexts: ParsedTextBlock[] }> = [];
  const notesTextsById = new Map<number, string>();
  let docSchemeColors = ['#FFFFFF', '#111827', '#808080', '#111827', '#E2E8F0', '#2563EB', '#06B6D4', '#8B5CF6'];

  if (docRecord) {
    const docChildren = iterateRecords(pptBytes, dv, docRecord.payloadStart, docRecord.payloadEnd);
    for (const ch of docChildren) {
      if (ch.recType === RT_DOCUMENT_ATOM && ch.payloadStart + 8 <= ch.payloadEnd) {
        const w = dv.getInt32(ch.payloadStart, true);
        const h = dv.getInt32(ch.payloadStart + 4, true);
        if (w > 500 && w < 30000 && h > 500 && h < 30000) {
          slideMasterW = w;
          slideMasterH = h;
        }
      } else if (ch.recType === RT_COLOR_SCHEME_ATOM && ch.payloadStart + 32 <= ch.payloadEnd) {
        const scheme: string[] = [];
        for (let i = 0; i < 8; i++) {
          const r = pptBytes[ch.payloadStart + i * 4];
          const g = pptBytes[ch.payloadStart + i * 4 + 1];
          const b = pptBytes[ch.payloadStart + i * 4 + 2];
          scheme.push(rgbxToHex(r, g, b));
        }
        docSchemeColors = scheme;
      } else if (ch.recType === RT_DRAWING_GROUP) {
        const dggChildren = iterateRecords(pptBytes, dv, ch.payloadStart, ch.payloadEnd);
        for (const dgg of dggChildren) {
          if (dgg.recType === OA_DGG_CONTAINER) {
            const inner = iterateRecords(pptBytes, dv, dgg.payloadStart, dgg.payloadEnd);
            for (const sub of inner) {
              if (sub.recType === OA_BSTORE_CONTAINER) {
                const fbseList = iterateRecords(pptBytes, dv, sub.payloadStart, sub.payloadEnd);
                fbseList.forEach((fbse, idx) => {
                  if (fbse.recType === OA_FBSE && fbse.payloadStart + 32 <= fbse.payloadEnd) {
                    const foDelay = dv.getUint32(fbse.payloadStart + 28, true);
                    const uri = pictures.byOffset.get(foDelay) || pictures.ordered[idx] || null;
                    blipList.push(uri);
                  }
                });
              }
            }
          }
        }
      } else if (ch.recType === RT_SLIDE_LIST_WITH_TEXT) {
        const listChildren = iterateRecords(pptBytes, dv, ch.payloadStart, ch.payloadEnd);
        if (ch.recInst === 0) {
          let currentEntry: { persistIdRef: number; tempRecs: RawRecord[] } | null = null;
          for (const item of listChildren) {
            if (item.recType === RT_SLIDE_PERSIST_ATOM && item.payloadStart + 4 <= item.payloadEnd) {
              if (currentEntry) {
                slideEntries.push({
                  persistIdRef: currentEntry.persistIdRef,
                  fallbackTexts: parseTextRecordsFromList(pptBytes, dv, currentEntry.tempRecs, docSchemeColors),
                });
              }
              currentEntry = {
                persistIdRef: dv.getUint32(item.payloadStart, true),
                tempRecs: [],
              };
            } else if (currentEntry) {
              currentEntry.tempRecs.push(item);
            }
          }
          if (currentEntry) {
            slideEntries.push({
              persistIdRef: currentEntry.persistIdRef,
              fallbackTexts: parseTextRecordsFromList(pptBytes, dv, currentEntry.tempRecs, docSchemeColors),
            });
          }
        } else if (ch.recInst === 2) {
          // Notes list
          let currentNoteId = 0;
          let tempRecs: RawRecord[] = [];
          for (const item of listChildren) {
            if (item.recType === RT_SLIDE_PERSIST_ATOM && item.payloadStart + 20 <= item.payloadEnd) {
              if (currentNoteId && tempRecs.length) {
                const blocks = parseTextRecordsFromList(pptBytes, dv, tempRecs, docSchemeColors);
                const text = blocks.map((b) => b.text.trim()).filter(Boolean).join('\n');
                if (text) notesTextsById.set(currentNoteId, text);
              }
              currentNoteId = dv.getUint32(item.payloadStart + 16, true) || dv.getUint32(item.payloadStart, true);
              tempRecs = [];
            } else {
              tempRecs.push(item);
            }
          }
          if (currentNoteId && tempRecs.length) {
            const blocks = parseTextRecordsFromList(pptBytes, dv, tempRecs, docSchemeColors);
            const text = blocks.map((b) => b.text.trim()).filter(Boolean).join('\n');
            if (text) notesTextsById.set(currentNoteId, text);
          }
        }
      }
    }
  }

  const resolveBlip = (blipIndex1Based: number | null): string | null => {
    if (!blipIndex1Based || blipIndex1Based <= 0) return null;
    return blipList[blipIndex1Based - 1] || pictures.ordered[blipIndex1Based - 1] || null;
  };

  // Resolve active slide records
  const resolvedSlides: Array<{ record: RawRecord; fallbackTexts: ParsedTextBlock[] }> = [];
  for (const entry of slideEntries) {
    const off = persistOffsets.get(entry.persistIdRef);
    if (off !== undefined) {
      const rec = readRecordHeader(pptBytes, dv, off);
      if (rec && rec.recType === RT_SLIDE) {
        resolvedSlides.push({ record: rec, fallbackTexts: entry.fallbackTexts });
      }
    }
  }
  if (resolvedSlides.length === 0) {
    for (let i = 0; i < fallbackSlideRecords.length; i++) {
      resolvedSlides.push({
        record: fallbackSlideRecords[i],
        fallbackTexts: slideEntries[i]?.fallbackTexts || [],
      });
    }
  }

  if (resolvedSlides.length === 0) {
    throw new Error('No se encontraron diapositivas legibles dentro de este archivo .ppt.');
  }

  const aspectRatio: '16:9' | '4:3' = slideMasterW / slideMasterH < 1.5 ? '4:3' : '16:9';
  const fitScale = Math.min(TARGET_SLIDE_W / slideMasterW, TARGET_SLIDE_H / slideMasterH);
  const offsetX = (TARGET_SLIDE_W - slideMasterW * fitScale) / 2;
  const offsetY = (TARGET_SLIDE_H - slideMasterH * fitScale) / 2;
  const toX = (mu: number) => offsetX + mu * fitScale;
  const toY = (mu: number) => offsetY + mu * fitScale;
  const toSize = (mu: number) => mu * fitScale;
  const fontScale = (slideMasterW * fitScale) / 720; // 1pt = 8 master units; 5760mu = 720pt

  const slideBox = {
    x: offsetX,
    y: offsetY,
    w: slideMasterW * fitScale,
    h: slideMasterH * fitScale,
  };

  const baseTitle = extractBaseTitle(filename, 'Presentación PowerPoint (.ppt)');
  const capped = resolvedSlides.slice(0, MAX_PPT_SLIDES);
  const slides: RenderedSlideSvg[] = [];
  const gradCounter = { n: 0 };

  for (let sIdx = 0; sIdx < capped.length; sIdx++) {
    onProgress?.(sIdx + 1, capped.length);
    const { record: slideRec, fallbackTexts } = capped[sIdx];
    const children = iterateRecords(pptBytes, dv, slideRec.payloadStart, slideRec.payloadEnd);

    let schemeColors = [...docSchemeColors];
    let notesIdRef = 0;
    let masterIdRef = 0;
    let slideFlags = 0x07;
    const shapes: EscherParsedShape[] = [];

    for (const ch of children) {
      if (ch.recType === RT_SLIDE_ATOM && ch.payloadStart + 22 <= ch.payloadEnd) {
        masterIdRef = dv.getUint32(ch.payloadStart + 12, true);
        notesIdRef = dv.getUint32(ch.payloadStart + 16, true);
        slideFlags = dv.getUint16(ch.payloadStart + 20, true);
      } else if (ch.recType === RT_COLOR_SCHEME_ATOM && ch.payloadStart + 32 <= ch.payloadEnd) {
        const scheme: string[] = [];
        for (let i = 0; i < 8; i++) {
          scheme.push(
            rgbxToHex(
              pptBytes[ch.payloadStart + i * 4],
              pptBytes[ch.payloadStart + i * 4 + 1],
              pptBytes[ch.payloadStart + i * 4 + 2]
            )
          );
        }
        schemeColors = scheme;
      } else if (ch.recType === RT_DRAWING) {
        collectShapesFromDg(pptBytes, dv, ch, schemeColors, shapes);
      }
    }

    // Inherit master background/shapes if requested by slideFlags
    if ((slideFlags & 0x04) && masterIdRef > 0 && persistOffsets.has(masterIdRef)) {
      const mRec = readRecordHeader(pptBytes, dv, persistOffsets.get(masterIdRef)!);
      if (mRec && mRec.recType === RT_SLIDE) {
        const mChildren = iterateRecords(pptBytes, dv, mRec.payloadStart, mRec.payloadEnd);
        const masterShapes: EscherParsedShape[] = [];
        for (const mch of mChildren) {
          if (mch.recType === RT_DRAWING) {
            collectShapesFromDg(pptBytes, dv, mch, schemeColors, masterShapes);
          }
        }
        const hasOwnBg = shapes.some((s) => s.isBackground && (!s.noFill || s.fillBlip));
        if (!hasOwnBg) {
          const masterBg = masterShapes.find((s) => s.isBackground);
          if (masterBg) shapes.unshift(masterBg);
        }
      }
    }

    let bgHex = schemeColors[0] || '#FFFFFF';
    let bgBody = `<rect x="${slideBox.x.toFixed(1)}" y="${slideBox.y.toFixed(1)}" width="${slideBox.w.toFixed(1)}" height="${slideBox.h.toFixed(1)}" fill="${bgHex}" />`;
    const svgDefs: string[] = [];
    const svgElements: string[] = [];
    const extractedTexts: string[] = [];
    let detectedTitle = '';

    for (const sh of shapes) {
      if (sh.isBackground) {
        const bgBlipUri = resolveBlip(sh.fillBlip);
        if (bgBlipUri) {
          bgBody = `<image href="${bgBlipUri}" x="${slideBox.x.toFixed(1)}" y="${slideBox.y.toFixed(1)}" width="${slideBox.w.toFixed(1)}" height="${slideBox.h.toFixed(1)}" preserveAspectRatio="xMidYMid slice" />`;
          bgHex = '#0F172A';
        } else if (!sh.noFill && sh.fillType >= 4 && sh.fillColor && sh.fillBackColor) {
          const gid = `pptbg_${++gradCounter.n}`;
          svgDefs.push(
            `<linearGradient id="${gid}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${sh.fillColor}" /><stop offset="100%" stop-color="${sh.fillBackColor}" /></linearGradient>`
          );
          bgBody = `<rect x="${slideBox.x.toFixed(1)}" y="${slideBox.y.toFixed(1)}" width="${slideBox.w.toFixed(1)}" height="${slideBox.h.toFixed(1)}" fill="url(#${gid})" />`;
          bgHex = sh.fillColor;
        } else if (!sh.noFill && sh.fillColor) {
          bgHex = sh.fillColor;
          bgBody = `<rect x="${slideBox.x.toFixed(1)}" y="${slideBox.y.toFixed(1)}" width="${slideBox.w.toFixed(1)}" height="${slideBox.h.toFixed(1)}" fill="${sh.fillColor}" fill-opacity="${sh.fillOpacity}" />`;
        }
        continue;
      }

      if (!sh.anchor) continue;
      const x = toX(sh.anchor.left);
      const y = toY(sh.anchor.top);
      const w = Math.max(1, toSize(sh.anchor.right - sh.anchor.left));
      const h = Math.max(1, toSize(sh.anchor.bottom - sh.anchor.top));

      const picUri = resolveBlip(sh.pib) || resolveBlip(sh.fillBlip);
      if (picUri && w > 2 && h > 2) {
        svgElements.push(
          `<image href="${picUri}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" preserveAspectRatio="none" />`
        );
      } else {
        const fillStr = !sh.noFill && sh.fillColor ? sh.fillColor : 'none';
        const strokeStr = !sh.noLine && sh.lineColor ? sh.lineColor : 'none';
        if ((fillStr !== 'none' || strokeStr !== 'none') && w > 1 && h > 1) {
          if (sh.shapeType === 3) {
            svgElements.push(
              `<ellipse cx="${(x + w / 2).toFixed(1)}" cy="${(y + h / 2).toFixed(1)}" rx="${(w / 2).toFixed(1)}" ry="${(h / 2).toFixed(1)}" fill="${fillStr}" fill-opacity="${sh.fillOpacity}" stroke="${strokeStr}" stroke-width="${sh.lineWidthPx.toFixed(1)}" />`
            );
          } else if (sh.shapeType === 20) {
            svgElements.push(
              `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + w).toFixed(1)}" y2="${(y + h).toFixed(1)}" stroke="${strokeStr !== 'none' ? strokeStr : '#94A3B8'}" stroke-width="${Math.max(2, sh.lineWidthPx).toFixed(1)}" />`
            );
          } else {
            const rx = sh.shapeType === 2 ? Math.min(w, h) * 0.12 : 0;
            svgElements.push(
              `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}" fill="${fillStr}" fill-opacity="${sh.fillOpacity}" stroke="${strokeStr}" stroke-width="${sh.lineWidthPx.toFixed(1)}" />`
            );
          }
        }
      }

      if (sh.textBlocks.length > 0) {
        const darkFill =
          !sh.noFill && sh.fillColor ? isHexColorDark(sh.fillColor) : isHexColorDark(bgHex);
        const padX = Math.min(24, w * 0.06);
        let curY = y + Math.min(24, h * 0.08);
        for (const tb of sh.textBlocks) {
          const clean = tb.text.trim();
          if (!clean) continue;
          extractedTexts.push(clean);
          if (!detectedTitle) detectedTitle = clean.split('\n')[0].slice(0, 120);
          const fontPx = Math.max(16, (tb.fontSizePt || 22) * fontScale * 1.15);
          const color = tb.color || (darkFill ? '#FFFFFF' : schemeColors[1] || '#111827');
          const lines = wrapSlideTextLines(clean, Math.max(60, w - padX * 2), fontPx);
          for (const line of lines) {
            curY += fontPx * 1.08;
            if (line) {
              const anchorAttr = tb.align === 'ctr' ? 'middle' : tb.align === 'r' ? 'end' : 'start';
              const tx = tb.align === 'ctr' ? x + w / 2 : tb.align === 'r' ? x + w - padX : x + padX;
              svgElements.push(
                `<text x="${tx.toFixed(1)}" y="${curY.toFixed(1)}" text-anchor="${anchorAttr}" font-family="${escapeXml(mapSlideFontFamily())}" font-size="${fontPx.toFixed(1)}" font-weight="${tb.bold ? '700' : '400'}" font-style="${tb.italic ? 'italic' : 'normal'}" fill="${color}">${escapeXml(line)}</text>`
              );
            }
            curY += fontPx * 0.18;
          }
        }
      }
    }

    // Fallback when text was stored in SlideListWithText rather than inline ClientTextbox
    if (extractedTexts.length === 0 && fallbackTexts.length > 0) {
      const darkBg = isHexColorDark(bgHex);
      let cursorY = slideBox.y + slideBox.h * 0.16;
      for (let idx = 0; idx < fallbackTexts.length; idx++) {
        const tb = fallbackTexts[idx];
        const clean = tb.text.trim();
        if (!clean) continue;
        extractedTexts.push(clean);
        if (!detectedTitle) detectedTitle = clean.split('\n')[0].slice(0, 120);
        const isTitle = tb.textType === 0 || tb.textType === 6 || idx === 0;
        const fontPx = Math.max(18, (tb.fontSizePt || (isTitle ? 42 : 26)) * fontScale * 1.15);
        const color =
          tb.color ||
          (darkBg ? '#FFFFFF' : isTitle ? schemeColors[3] || '#111827' : schemeColors[1] || '#1E293B');
        const lines = wrapSlideTextLines(clean, slideBox.w * 0.82, fontPx);
        for (const line of lines) {
          cursorY += fontPx * 1.12;
          if (line) {
            const anchorAttr = tb.align === 'ctr' || isTitle ? 'middle' : 'start';
            const tx = anchorAttr === 'middle' ? slideBox.x + slideBox.w / 2 : slideBox.x + slideBox.w * 0.09;
            svgElements.push(
              `<text x="${tx.toFixed(1)}" y="${cursorY.toFixed(1)}" text-anchor="${anchorAttr}" font-family="${escapeXml(mapSlideFontFamily())}" font-size="${fontPx.toFixed(1)}" font-weight="${tb.bold || isTitle ? '700' : '400'}" fill="${color}">${escapeXml(line)}</text>`
            );
          }
          cursorY += fontPx * 0.22;
        }
        cursorY += fontPx * 0.45;
      }
    }

    let notesText = '';
    if (notesIdRef > 0) {
      notesText = notesTextsById.get(notesIdRef) || '';
      if (!notesText && persistOffsets.has(notesIdRef)) {
        const nRec = readRecordHeader(pptBytes, dv, persistOffsets.get(notesIdRef)!);
        if (nRec && nRec.recType === RT_NOTES) {
          const nChildren = iterateRecords(pptBytes, dv, nRec.payloadStart, nRec.payloadEnd);
          const noteShapes: EscherParsedShape[] = [];
          for (const nch of nChildren) {
            if (nch.recType === RT_DRAWING) {
              collectShapesFromDg(pptBytes, dv, nch, schemeColors, noteShapes);
            }
          }
          notesText = noteShapes
            .flatMap((ns) => ns.textBlocks.map((tb) => tb.text.trim()))
            .filter(Boolean)
            .join('\n');
        }
      }
    }

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${TARGET_SLIDE_W}" height="${TARGET_SLIDE_H}" viewBox="0 0 ${TARGET_SLIDE_W} ${TARGET_SLIDE_H}">
  <defs>${svgDefs.join('\n')}</defs>
  <rect x="0" y="0" width="${TARGET_SLIDE_W}" height="${TARGET_SLIDE_H}" fill="#000000" />
  ${bgBody}
  ${svgElements.join('\n')}
</svg>`;

    slides.push({
      title: detectedTitle || `Diapositiva ${sIdx + 1}`,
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
    description: `Importado desde PowerPoint .ppt (${slides.length} diapositivas)`,
    sourceFormat: 'ppt',
    aspectRatio,
    slides,
  };
}
