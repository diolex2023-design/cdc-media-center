import * as CFB from 'cfb';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { renderPresentationToSvgSlides } from './presentationRenderer';

// Valid 1x1 transparent/cyan PNG pixel
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SAMPLE_PNG_BYTES = Uint8Array.from(Buffer.from(SAMPLE_PNG_BASE64, 'base64'));

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function makeRecord(recVer: number, recInst: number, recType: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, (recVer & 0x0f) | ((recInst & 0x0fff) << 4), true);
  dv.setUint16(2, recType, true);
  dv.setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function makeUtf16Bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

function makeOptRecord(props: Array<[number, number]>): Uint8Array {
  const payload = new Uint8Array(props.length * 6);
  const dv = new DataView(payload.buffer);
  props.forEach(([id, val], idx) => {
    dv.setUint16(idx * 6, id, true);
    dv.setUint32(idx * 6 + 2, val, true);
  });
  return makeRecord(0x3, props.length, 0xf00b, payload);
}

export function buildSampleBinaryPptBytes(): Uint8Array {
  // 1) Pictures stream with 1 PNG blip (0xF01E)
  const blipHeader = new Uint8Array(17);
  const pngBlipRecord = makeRecord(0x0, 0x6e0, 0xf01e, concatBytes(blipHeader, SAMPLE_PNG_BYTES));

  // 2) Document container (RT_DOCUMENT = 1000)
  const docAtomPayload = new Uint8Array(40);
  const docDv = new DataView(docAtomPayload.buffer);
  docDv.setInt32(0, 7680, true); // 16:9 width in master units (960pt * 8)
  docDv.setInt32(4, 4320, true); // 16:9 height in master units (540pt * 8)
  const docAtom = makeRecord(0x1, 0x0, 1001, docAtomPayload);

  // ColorSchemeAtom (2032): dark background (#0B1220) + light text (#FFFFFF)
  const schemePayload = new Uint8Array(32);
  const setScheme = (slot: number, r: number, g: number, b: number) => {
    schemePayload[slot * 4] = r;
    schemePayload[slot * 4 + 1] = g;
    schemePayload[slot * 4 + 2] = b;
  };
  setScheme(0, 0x0b, 0x12, 0x20); // bg
  setScheme(1, 0xff, 0xff, 0xff); // text
  setScheme(2, 0x94, 0xa3, 0xb8);
  setScheme(3, 0x06, 0xb6, 0xd4); // accent
  const colorScheme = makeRecord(0x0, 0x1, 2032, schemePayload);

  // SlideListWithText (4080, inst=0) pointing to Slide Persist ID 2
  const slidePersistPayload = new Uint8Array(20);
  new DataView(slidePersistPayload.buffer).setUint32(0, 2, true);
  const slideList = makeRecord(
    0xf,
    0x0,
    4080,
    makeRecord(0x0, 0x0, 1011, slidePersistPayload)
  );

  // SlideListWithText (4080, inst=2) notes matching notesIdRef = 3
  const notePersistPayload = new Uint8Array(20);
  const npDv = new DataView(notePersistPayload.buffer);
  npDv.setUint32(0, 3, true);
  npDv.setUint32(16, 3, true);
  const notesList = makeRecord(
    0xf,
    0x2,
    4080,
    concatBytes(
      makeRecord(0x0, 0x0, 1011, notePersistPayload),
      makeRecord(0x0, 0x0, 4000, makeUtf16Bytes('Nota pastoral de prueba PPT'))
    )
  );

  const docContainer = makeRecord(
    0xf,
    0x0,
    1000,
    concatBytes(docAtom, colorScheme, slideList, notesList)
  );

  // 3) Slide container (RT_SLIDE = 1006)
  const slideAtomPayload = new Uint8Array(24);
  const saDv = new DataView(slideAtomPayload.buffer);
  saDv.setUint32(12, 0, true); // masterIdRef
  saDv.setUint32(16, 3, true); // notesIdRef
  saDv.setUint16(20, 0x07, true);
  const slideAtom = makeRecord(0x2, 0x0, 1007, slideAtomPayload);

  // Background shape (OA_SP flags bit 0x0400)
  const bgSpPayload = new Uint8Array(8);
  new DataView(bgSpPayload.buffer).setUint32(4, 0x0400, true);
  const bgShape = makeRecord(
    0xf,
    0x0,
    0xf004,
    concatBytes(
      makeRecord(0x2, 0x0, 0xf00a, bgSpPayload),
      makeOptRecord([[0x0181, 0x00171e0f]]) // fillColor BGR
    )
  );

  // Image shape (Picture frame with blip index 1)
  const picAnchorPayload = new Uint8Array(8);
  const picDv = new DataView(picAnchorPayload.buffer);
  picDv.setInt16(0, 400, true); // top
  picDv.setInt16(2, 600, true); // left
  picDv.setInt16(4, 2400, true); // right
  picDv.setInt16(6, 1600, true); // bottom
  const picShape = makeRecord(
    0xf,
    0x0,
    0xf004,
    concatBytes(
      makeRecord(0x2, 75, 0xf00a, new Uint8Array(8)),
      makeOptRecord([[0x0104, 1]]), // pib = 1
      makeRecord(0x0, 0x0, 0xf010, picAnchorPayload)
    )
  );

  // Text shape (ClientAnchor + ClientTextbox)
  const txtAnchorPayload = new Uint8Array(8);
  const taDv = new DataView(txtAnchorPayload.buffer);
  taDv.setInt16(0, 1800, true); // top
  taDv.setInt16(2, 600, true); // left
  taDv.setInt16(4, 7000, true); // right
  taDv.setInt16(6, 3200, true); // bottom
  const clientTextbox = makeRecord(
    0xf,
    0x0,
    0xf00d,
    concatBytes(
      makeRecord(0x0, 0x0, 3999, new Uint8Array(4)), // textType = 0 (title)
      makeRecord(0x0, 0x0, 4000, makeUtf16Bytes('Culto de Avivamiento 97-2003'))
    )
  );
  const txtShape = makeRecord(
    0xf,
    0x0,
    0xf004,
    concatBytes(
      makeRecord(0x2, 1, 0xf00a, new Uint8Array(8)),
      makeOptRecord([[0x0181, 0x000080ff], [0x01bf, 0x00100010]]),
      makeRecord(0x0, 0x0, 0xf010, txtAnchorPayload),
      clientTextbox
    )
  );

  const dgContainer = makeRecord(
    0xf,
    0x0,
    0xf002,
    makeRecord(0xf, 0x0, 0xf003, concatBytes(picShape, txtShape))
  );
  const ppDrawing = makeRecord(0xf, 0x0, 1036, concatBytes(dgContainer, bgShape));
  const slideContainer = makeRecord(0xf, 0x0, 1006, concatBytes(slideAtom, ppDrawing, colorScheme));

  // PersistDirectoryAtom (6002): id 1 -> docContainer (offset 0), id 2 -> slideContainer
  const slideOffset = docContainer.length;
  const pdPayload = new Uint8Array(12);
  const pdDv = new DataView(pdPayload.buffer);
  pdDv.setUint32(0, (1 & 0x000fffff) | ((2 & 0x0fff) << 20), true); // startId=1, count=2
  pdDv.setUint32(4, 0, true);
  pdDv.setUint32(8, slideOffset, true);
  const persistDir = makeRecord(0x0, 0x0, 6002, pdPayload);

  // UserEditAtom (4085) pointing to persistDir
  const persistDirOffset = docContainer.length + slideContainer.length;
  const userEditPayload = new Uint8Array(28);
  const ueDv = new DataView(userEditPayload.buffer);
  ueDv.setUint32(8, 1, true); // docPersistIdRef
  ueDv.setUint32(12, 0, true); // lastUserEditAtomOffset
  ueDv.setUint32(16, persistDirOffset, true); // persistDirOffset
  const userEdit = makeRecord(0x0, 0x0, 4085, userEditPayload);

  const pptDocBytes = concatBytes(docContainer, slideContainer, persistDir, userEdit);

  // Build Current User stream referencing lastEditOffset
  const userEditOffset = docContainer.length + slideContainer.length + persistDir.length;
  const cuPayload = new Uint8Array(24);
  const cuDv = new DataView(cuPayload.buffer);
  cuDv.setUint32(0, 20, true); // size
  cuDv.setUint32(4, 0xe391c05f, true); // unencrypted magic token
  cuDv.setUint32(8, userEditOffset, true);
  const currentUserStream = makeRecord(0x0, 0x0, 4086, cuPayload);

  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, 'PowerPoint Document', Array.from(pptDocBytes));
  CFB.utils.cfb_add(cfb, 'Pictures', Array.from(pngBlipRecord));
  CFB.utils.cfb_add(cfb, 'Current User', Array.from(currentUserStream));

  return new Uint8Array(CFB.write(cfb, { type: 'buffer' }) as Buffer);
}

async function buildRichPptxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();

  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <a:themeElements>
    <a:clrScheme name="Sanctuary">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
      <a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="06B6D4"/></a:accent1>
      <a:accent2><a:srgbClr val="2563EB"/></a:accent2>
      <a:accent3><a:srgbClr val="10B981"/></a:accent3>
      <a:accent4><a:srgbClr val="F59E0B"/></a:accent4>
      <a:accent5><a:srgbClr val="8B5CF6"/></a:accent5>
      <a:accent6><a:srgbClr val="EC4899"/></a:accent6>
    </a:clrScheme>
  </a:themeElements>
</a:theme>`
  );

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="070B12"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="10" name="MasterAccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="182880"/></a:xfrm>
          <a:prstGeom prst="rect"/>
          <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
        </p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldMaster>`
  );

  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree/></p:cSld>
</p:sldLayout>`
  );

  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`
  );

  zip.file('ppt/media/logo.png', SAMPLE_PNG_BYTES);

  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="2" name="Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rId2"/></p:blipFill>
        <p:spPr><a:xfrm><a:off x="600000" y="600000"/><a:ext cx="1200000" cy="1200000"/></a:xfrm></p:spPr>
      </p:pic>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="2000000"/><a:ext cx="10363200" cy="1200000"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:p><a:r><a:rPr sz="4800" b="1"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:rPr><a:t>Congreso Fuego Santo</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
  );

  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp>
    <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
    <p:txBody><a:p><a:r><a:t>Entrada coral</a:t></a:r></a:p></p:txBody>
  </p:sp></p:spTree></p:cSld>
</p:notes>`
  );

  const buf = await zip.generateAsync({ type: 'uint8array' });
  return buf;
}

describe('shared/presentationRenderer', () => {
  it('renders PPTX preserving master background, master shape, embedded PNG, theme colors, and notes', async () => {
    const bytes = await buildRichPptxBytes();
    const res = await renderPresentationToSvgSlides(bytes, 'Congreso.pptx');

    expect(res.sourceFormat).toBe('pptx');
    expect(res.title).toBe('Congreso');
    expect(res.slides).toHaveLength(1);

    const slide = res.slides[0];
    expect(slide.title).toBe('Congreso Fuego Santo');
    expect(slide.notes).toBe('Entrada coral');
    expect(slide.svg).toContain('#070b12');
    expect(slide.svg.toLowerCase()).toContain('#06b6d4'); // master accent bar
    expect(slide.svg).toContain(`data:image/png;base64,${SAMPLE_PNG_BASE64}`);
    expect(slide.svg).toContain('Congreso Fuego Santo');
  });

  it('renders binary .ppt (97-2003 OLE2) preserving background color, Pictures PNG blip, text, and notes', async () => {
    const bytes = buildSampleBinaryPptBytes();
    const res = await renderPresentationToSvgSlides(bytes, 'Avivamiento.ppt');

    expect(res.sourceFormat).toBe('ppt');
    expect(res.title).toBe('Avivamiento');
    expect(res.aspectRatio).toBe('16:9');
    expect(res.slides).toHaveLength(1);

    const slide = res.slides[0];
    expect(slide.title).toBe('Culto de Avivamiento 97-2003');
    expect(slide.notes).toBe('Nota pastoral de prueba PPT');
    expect(slide.svg).toContain(`data:image/png;base64,${SAMPLE_PNG_BASE64}`);
    expect(slide.svg).toContain('Culto de Avivamiento');
    expect(slide.svg).toContain('97-2003');
  });

  it('handles .pptx archives that were renamed to .ppt extension seamlessly', async () => {
    const bytes = await buildRichPptxBytes();
    const res = await renderPresentationToSvgSlides(bytes, 'Renombrado.ppt');

    expect(res.slides).toHaveLength(1);
    expect(res.slides[0].title).toBe('Congreso Fuego Santo');
  });

  it('rejects password-encrypted .ppt OLE2 containers with a clear Spanish message', async () => {
    const cfb = CFB.utils.cfb_new();
    CFB.utils.cfb_add(cfb, 'EncryptedPackage', [1, 2, 3, 4]);
    CFB.utils.cfb_add(cfb, 'EncryptionInfo', [1, 2, 3, 4]);
    const encryptedBytes = new Uint8Array(CFB.write(cfb, { type: 'buffer' }) as Buffer);

    await expect(renderPresentationToSvgSlides(encryptedBytes, 'protegido.ppt')).rejects.toThrow(
      'protegido con contraseña'
    );
  });
});
