import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, describe, expect, it } from 'vitest';
import { UPLOADS_DIR } from './db';
import * as CFB from 'cfb';
import { importPresentationBuffer } from './presentation-importer';

const generatedUploadFiles: string[] = [];

function buildMinimalBinaryPptBuffer(): Buffer {
  const pngBytes = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    )
  );
  const concat = (...chunks: Uint8Array[]) => {
    const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  };
  const rec = (ver: number, inst: number, type: number, payload: Uint8Array) => {
    const out = new Uint8Array(8 + payload.length);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, (ver & 0x0f) | ((inst & 0x0fff) << 4), true);
    dv.setUint16(2, type, true);
    dv.setUint32(4, payload.length, true);
    out.set(payload, 8);
    return out;
  };
  const utf16 = (t: string) => {
    const out = new Uint8Array(t.length * 2);
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      out[i * 2] = c & 0xff;
      out[i * 2 + 1] = (c >> 8) & 0xff;
    }
    return out;
  };

  const docAtomPayload = new Uint8Array(40);
  const docDv = new DataView(docAtomPayload.buffer);
  docDv.setInt32(0, 7680, true);
  docDv.setInt32(4, 4320, true);

  const slidePersistPayload = new Uint8Array(20);
  new DataView(slidePersistPayload.buffer).setUint32(0, 2, true);
  const notePersistPayload = new Uint8Array(20);
  new DataView(notePersistPayload.buffer).setUint32(0, 3, true);
  new DataView(notePersistPayload.buffer).setUint32(16, 3, true);

  const docContainer = rec(
    0xf,
    0,
    1000,
    concat(
      rec(1, 0, 1001, docAtomPayload),
      rec(0xf, 0, 4080, rec(0, 0, 1011, slidePersistPayload)),
      rec(0xf, 2, 4080, concat(rec(0, 0, 1011, notePersistPayload), rec(0, 0, 4000, utf16('Nota pastoral de prueba PPT'))))
    )
  );

  const slideAtomPayload = new Uint8Array(24);
  new DataView(slideAtomPayload.buffer).setUint32(16, 3, true);
  new DataView(slideAtomPayload.buffer).setUint16(20, 0x07, true);
  const anchorPayload = new Uint8Array(8);
  const adv = new DataView(anchorPayload.buffer);
  adv.setInt16(0, 600, true);
  adv.setInt16(2, 600, true);
  adv.setInt16(4, 7000, true);
  adv.setInt16(6, 2600, true);

  const slideContainer = rec(
    0xf,
    0,
    1006,
    concat(
      rec(2, 0, 1007, slideAtomPayload),
      rec(
        0xf,
        0,
        1036,
        rec(
          0xf,
          0,
          0xf002,
          rec(
            0xf,
            0,
            0xf003,
            rec(
              0xf,
              0,
              0xf004,
              concat(
                rec(2, 1, 0xf00a, new Uint8Array(8)),
                rec(0, 0, 0xf010, anchorPayload),
                rec(0xf, 0, 0xf00d, concat(rec(0, 0, 3999, new Uint8Array(4)), rec(0, 0, 4000, utf16('Culto de Avivamiento 97-2003'))))
              )
            )
          )
        )
      )
    )
  );

  const pdPayload = new Uint8Array(12);
  const pdDv = new DataView(pdPayload.buffer);
  pdDv.setUint32(0, 1 | (2 << 20), true);
  pdDv.setUint32(4, 0, true);
  pdDv.setUint32(8, docContainer.length, true);
  const persistDir = rec(0, 0, 6002, pdPayload);

  const uePayload = new Uint8Array(28);
  const ueDv = new DataView(uePayload.buffer);
  ueDv.setUint32(8, 1, true);
  ueDv.setUint32(16, docContainer.length + slideContainer.length, true);
  const userEdit = rec(0, 0, 4085, uePayload);

  const pptDocBytes = concat(docContainer, slideContainer, persistDir, userEdit);
  const picBlip = rec(0, 0x6e0, 0xf01e, concat(new Uint8Array(17), pngBytes));

  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, 'PowerPoint Document', Array.from(pptDocBytes));
  CFB.utils.cfb_add(cfb, 'Pictures', Array.from(picBlip));
  return CFB.write(cfb, { type: 'buffer' }) as Buffer;
}

async function buildSamplePptxBuffer(): Promise<Buffer> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
  </p:sldIdLst>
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
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:solidFill><a:srgbClr val="0B0F17"/></a:solidFill>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Title 1"/>
          <p:cNvSpPr/>
          <p:nvPr><p:ph type="ctrTitle"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="10363200" cy="1371600"/></a:xfrm>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:p><a:r><a:rPr sz="4400" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Bienvenidos a Casa</a:t></a:r></a:p>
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
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:txBody>
          <a:p><a:r><a:t>Leer Salmo 23 al iniciar</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`
  );

  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('server/presentation-importer', () => {
  afterAll(() => {
    for (const url of generatedUploadFiles) {
      const fileName = path.basename(url);
      const fullPath = path.resolve(UPLOADS_DIR, fileName);
      if (fs.existsSync(fullPath)) {
        fs.rmSync(fullPath, { force: true });
      }
    }
  });

  it('renders a valid PPTX slide to PNG with extracted title and speaker notes', async () => {
    const buffer = await buildSamplePptxBuffer();
    const result = await importPresentationBuffer(buffer, 'Culto_Especial.pptx');

    expect(result.sourceFormat).toBe('pptx');
    expect(result.title).toBe('Culto_Especial');
    expect(result.slides).toHaveLength(1);
    expect(result.slides[0].title).toBe('Bienvenidos a Casa');
    expect(result.slides[0].notes).toBe('Leer Salmo 23 al iniciar');
    expect(result.slides[0].render_mode).toBe('image_slide');
    expect(result.slides[0].slide_image_url).toMatch(/^\/uploads\/slide-.*\.png$/);

    generatedUploadFiles.push(result.slides[0].slide_image_url);
    const renderedFile = path.resolve(UPLOADS_DIR, path.basename(result.slides[0].slide_image_url));
    expect(fs.existsSync(renderedFile)).toBe(true);
    expect(fs.statSync(renderedFile).size).toBeGreaterThan(500);
  });

  it('renders a binary .ppt (97-2003) deck to PNG slides without requiring external LibreOffice', async () => {
    const pptBuf = buildMinimalBinaryPptBuffer();
    const result = await importPresentationBuffer(pptBuf, 'Campamento_Clasico.ppt');

    expect(result.sourceFormat).toBe('ppt');
    expect(result.title).toBe('Campamento_Clasico');
    expect(result.slides).toHaveLength(1);
    expect(result.slides[0].title).toBe('Culto de Avivamiento 97-2003');
    expect(result.slides[0].notes).toBe('Nota pastoral de prueba PPT');
    expect(result.slides[0].render_mode).toBe('image_slide');
    expect(result.slides[0].slide_image_url).toMatch(/^\/uploads\/slide-.*\.png$/);

    generatedUploadFiles.push(result.slides[0].slide_image_url);
    const renderedFile = path.resolve(UPLOADS_DIR, path.basename(result.slides[0].slide_image_url));
    expect(fs.existsSync(renderedFile)).toBe(true);
    expect(fs.statSync(renderedFile).size).toBeGreaterThan(500);
  });

  it('rejects invalid PDF headers, malformed PPTX archives, and unsupported file extensions', async () => {
    await expect(importPresentationBuffer(Buffer.from('not a pdf'), 'bad.pdf')).rejects.toThrow('%PDF-');

    const emptyZip = await new JSZip().generateAsync({ type: 'nodebuffer' });
    await expect(importPresentationBuffer(emptyZip, 'broken.pptx')).rejects.toThrow('PowerPoint');

    await expect(importPresentationBuffer(Buffer.from('hello'), 'notes.txt')).rejects.toThrow(
      'Formato no soportado'
    );
  });
});
