import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('cloud media chunks query compliance with firestore.rules', () => {
  it('filters mediaAssets chunks queries by assetId in both mediaStorage and contentRoutes', () => {
    const mediaStorageSrc = readFileSync(resolve(process.cwd(), 'src/services/cloud/mediaStorage.ts'), 'utf8');
    const contentRoutesSrc = readFileSync(resolve(process.cwd(), 'src/services/cloud/contentRoutes.ts'), 'utf8');
    const rulesSrc = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');

    expect(rulesSrc).toContain('resource.data.assetId == assetId');
    expect(mediaStorageSrc).toMatch(/collection\(db,\s*'mediaAssets',\s*cleanId,\s*'chunks'\),\s*where\('assetId',\s*'==',\s*cleanId\)/);
    expect(contentRoutesSrc).toMatch(/collection\(db,\s*'mediaAssets',\s*id,\s*'chunks'\),\s*where\('assetId',\s*'==',\s*id\)/);
  });
});
