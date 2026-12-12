import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, describe, expect, it } from 'vitest';
import { UPLOADS_DIR } from './db';
import { importPresentationBuffer } from './presentation-importer';

const generatedUploadFiles: string[] = [];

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

  it('rejects invalid PDF headers, malformed PPTX archives, and unsupported file extensions', async () => {
    await expect(importPresentationBuffer(Buffer.from('not a pdf'), 'bad.pdf')).rejects.toThrow('%PDF-');

    const emptyZip = await new JSZip().generateAsync({ type: 'nodebuffer' });
    await expect(importPresentationBuffer(emptyZip, 'broken.pptx')).rejects.toThrow('PowerPoint');

    await expect(importPresentationBuffer(Buffer.from('hello'), 'notes.txt')).rejects.toThrow(
      'Formato no soportado'
    );
  });
});
