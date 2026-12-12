import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * Adversarial Security Test Suite for firestore.rules.
 * Covers all 20 attack vectors in security_spec.md plus Dynamic First-Admin Bootstrap.
 * Automatically executes live @firebase/rules-unit-testing assertions whenever the
 * Firestore Emulator is available (FIRESTORE_EMULATOR_HOST or 127.0.0.1:8080).
 */

export const DIRTY_DOZEN_CASES = [
  {
    id: 1,
    name: 'Privilege escalation on /users/{uid} create',
    path: 'users/attacker_uid',
    operation: 'create',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_uid',
      displayName: 'Attacker',
      avatarUrl: '',
      roleSlug: 'admin_total',
      isActive: true,
      ministryIds: [],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-promotion on /users/{uid} update',
    path: 'users/member_uid',
    operation: 'update',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    payload: { roleSlug: 'admin_total' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user PII get on /users/{other}/private/info',
    path: 'users/victim_uid/private/info',
    operation: 'get',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Private PII collection list',
    path: 'users/victim_uid/private',
    operation: 'list',
    auth: { uid: 'member_uid', email: 'member@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow ghost field injection on /songs/{songId}',
    path: 'songs/song_1',
    operation: 'create',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: {
      title: 'Test',
      author: 'CDC',
      musicalKey: 'G',
      bpm: 72,
      category: 'adoracion',
      backgroundUrl: '',
      sections: [],
      ownerId: 'op_uid',
      isActive: true,
      version: 1,
      isVerified: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Unverified admin email spoofing',
    path: 'settings/church_name',
    operation: 'update',
    auth: { uid: 'spoof_uid', email: 'admin@example.com', email_verified: false },
    payload: { value: 'Hacked' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Collaborator hijack on /liveBroadcast/current',
    path: 'liveBroadcast/current',
    operation: 'update',
    auth: { uid: 'collab_uid', email: 'collab@example.com', email_verified: true },
    payload: { uiTheme: 'minimalist' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Document ID poisoning (1500-char ID)',
    path: `songs/${'a'.repeat(1500)}`,
    operation: 'create',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Owner spoofing on /events/{eventId} create',
    path: 'events/evt_1',
    operation: 'create',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: { ownerId: 'someone_else' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable ownerId modification on /events/{eventId} update',
    path: 'events/evt_1',
    operation: 'update',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: { ownerId: 'another_uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Archived event update bypass',
    path: 'events/evt_archived',
    operation: 'update',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: { status: 'live' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Audit log mutation/deletion attempt',
    path: 'auditLogs/log_1',
    operation: 'delete',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Non-admin collaborator reading /settings/screen_access_token',
    path: 'settings/screen_access_token',
    operation: 'get',
    auth: { uid: 'collab_uid', email: 'collab@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Non-admin listing /settings collection',
    path: 'settings',
    operation: 'list',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 15,
    name: 'Unsafe javascript: URI injection on /mediaAssets/{assetId}',
    path: 'mediaAssets/asset_xss',
    operation: 'create',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: {
      title: 'Bad URL',
      mediaType: 'image',
      sourceType: 'url',
      url: 'javascript:alert(1)',
      mimeType: 'image/png',
      fileSize: 0,
      durationSec: 0,
      category: 'general',
      tags: '',
      driveFileId: '',
      youtubeId: '',
      ownerId: 'op_uid',
      isActive: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 16,
    name: 'Unsafe javascript: URL injection in /liveBroadcast/current projection',
    path: 'liveBroadcast/current',
    operation: 'update',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: {
      uiTheme: 'original',
      projection: { mediaUrl: 'javascript:alert(1)' },
      obs: {},
      stage: {},
      audio: {},
      updatedBy: 'op_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 17,
    name: 'Non-owner operator wiping /bibleChapters/{id} verses',
    path: 'bibleChapters/RVR1960_43_3',
    operation: 'update',
    auth: { uid: 'other_op_uid', email: 'other@example.com', email_verified: true },
    payload: {
      verses: [],
      isActive: false,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 18,
    name: 'Suspended admin marker write blocked via /users/{uid}.isActive == false',
    path: 'settings/church_name',
    operation: 'update',
    auth: { uid: 'suspended_admin_uid', email: 'suspended@example.com', email_verified: true },
    payload: { value: 'Takeover' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 19,
    name: 'Invalid storagePath traversal injection on /mediaAssets/{assetId}',
    path: 'mediaAssets/asset_path_inject',
    operation: 'create',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: {
      title: 'Traversal',
      mediaType: 'video',
      sourceType: 'firebase',
      url: 'https://firebasestorage.googleapis.com/v0/b/test/o/media.mp4',
      storagePath: '../../etc/passwd',
      mimeType: 'video/mp4',
      fileSize: 1024,
      durationSec: 10,
      category: 'video',
      tags: '',
      driveFileId: '',
      youtubeId: '',
      ownerId: 'op_uid',
      isActive: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 20,
    name: 'Orphaned or parent-mismatched media chunk injection on /mediaAssets/{id}/chunks/{chunkId}',
    path: 'mediaAssets/asset_a/chunks/chunk_0000',
    operation: 'create',
    auth: { uid: 'op_uid', email: 'op@example.com', email_verified: true },
    payload: {
      assetId: 'asset_other',
      chunkIndex: 0,
      data: 'AAAA',
      ownerId: 'op_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
] as const;

const ROOT = process.cwd();
const rulesSource = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const storageRulesSource = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8');
const firebaseCloudSource = fs.readFileSync(path.join(ROOT, 'src/services/firebaseCloud.ts'), 'utf8');
const firebaseClientSource = fs.readFileSync(path.join(ROOT, 'src/services/firebaseClient.ts'), 'utf8');

async function detectEmulatorHost(): Promise<{ host: string; port: number } | null> {
  const raw = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  if (raw) {
    const [host, portStr] = raw.split(':');
    const port = Number(portStr || 8080);
    if (host && Number.isFinite(port)) {
      return { host, port };
    }
  }
  const host = '127.0.0.1';
  const port = 8080;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 350);
    const res = await fetch(`http://${host}:${port}/`, { signal: controller.signal });
    clearTimeout(timer);
    const body = (await res.text()).trim();
    if (res.ok && body === 'Ok') {
      return { host, port };
    }
  } catch {
    // Emulator not running locally
  }
  return null;
}

describe('Firestore Security Rules — Static Invariants & Adversarial Spec', () => {
  it('enforces default-deny catch-all in both firestore.rules and storage.rules', () => {
    expect(rulesSource).toContain('match /{document=**}');
    expect(rulesSource).toContain('allow read, write: if false;');
    expect(storageRulesSource).toContain('match /{allPaths=**}');
    expect(storageRulesSource).toContain('allow read, write: if false;');
  });

  it('contains zero hardcoded personal emails across rules and auth bootstrap code', () => {
    const forbiddenEmail = ['diolex2023', 'gmail.com'].join('@');
    expect(rulesSource).not.toContain(forbiddenEmail);
    expect(storageRulesSource).not.toContain(forbiddenEmail);
    expect(firebaseCloudSource).not.toContain(forbiddenEmail);
    expect(firebaseClientSource).not.toContain(forbiddenEmail);
    expect(rulesSource).not.toContain('isBootstrappedAdminEmail');
  });

  it('implements atomic first-admin bootstrap claim guarded by settings/public_bootstrap', () => {
    expect(rulesSource).toContain('function isBootstrapPending()');
    expect(rulesSource).toContain('function isClaimingInitialAdmin()');
    expect(rulesSource).toContain('existsAfter(/databases/$(database)/documents/settings/public_bootstrap)');
    expect(rulesSource).toContain('existsAfter(/databases/$(database)/documents/admins/$(request.auth.uid))');
    expect(rulesSource).toContain("roleSlug == 'admin_total'");
  });

  it('tracks all 20 adversarial attack vectors from security_spec.md', () => {
    expect(DIRTY_DOZEN_CASES).toHaveLength(20);
    for (const c of DIRTY_DOZEN_CASES) {
      expect(c.expected).toBe('PERMISSION_DENIED');
      expect(c.path.length).toBeGreaterThan(0);
    }
  });
});

const emulatorTarget = await detectEmulatorHost();

describe.skipIf(!emulatorTarget)('Firestore Emulator — 20 Adversarial Vectors + Dynamic Bootstrap', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'cdc-rules-test',
      firestore: {
        rules: rulesSource,
        host: emulatorTarget!.host,
        port: emulatorTarget!.port,
      },
    });
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const now = serverTimestamp();

      await setDoc(doc(db, 'settings', 'public_bootstrap'), {
        key: 'public_bootstrap',
        value: 'Casa de Campeones',
        description: 'Sistema inicializado',
        updatedBy: 'admin_uid',
        updatedAt: now,
      });
      await setDoc(doc(db, 'settings', 'church_name'), {
        key: 'church_name',
        value: 'Casa de Campeones',
        description: 'Nombre oficial',
        updatedBy: 'admin_uid',
        updatedAt: now,
      });
      await setDoc(doc(db, 'settings', 'screen_access_token'), {
        key: 'screen_access_token',
        value: 'super-secret-token',
        description: 'Token privado',
        updatedBy: 'admin_uid',
        updatedAt: now,
      });

      await setDoc(doc(db, 'admins', 'admin_uid'), {
        uid: 'admin_uid',
        email: 'admin@example.com',
        createdAt: now,
      });
      await setDoc(doc(db, 'users', 'admin_uid'), {
        uid: 'admin_uid',
        displayName: 'Admin',
        avatarUrl: '',
        roleSlug: 'admin_total',
        isActive: true,
        ministryIds: [],
        createdAt: now,
        updatedAt: now,
      });

      // Suspended admin marker: has /admins entry, but /users/{uid}.isActive == false
      await setDoc(doc(db, 'admins', 'suspended_admin_uid'), {
        uid: 'suspended_admin_uid',
        email: 'suspended@example.com',
        createdAt: now,
      });
      await setDoc(doc(db, 'users', 'suspended_admin_uid'), {
        uid: 'suspended_admin_uid',
        displayName: 'Suspended Admin',
        avatarUrl: '',
        roleSlug: 'admin_total',
        isActive: false,
        ministryIds: [],
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'users', 'op_uid'), {
        uid: 'op_uid',
        displayName: 'Operador',
        avatarUrl: '',
        roleSlug: 'operador_audiovisual',
        isActive: true,
        ministryIds: [],
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'other_op_uid'), {
        uid: 'other_op_uid',
        displayName: 'Otro Operador',
        avatarUrl: '',
        roleSlug: 'operador_audiovisual',
        isActive: true,
        ministryIds: [],
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'collab_uid'), {
        uid: 'collab_uid',
        displayName: 'Colaborador',
        avatarUrl: '',
        roleSlug: 'colaborador',
        isActive: true,
        ministryIds: [],
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'member_uid'), {
        uid: 'member_uid',
        displayName: 'Member',
        avatarUrl: '',
        roleSlug: 'colaborador',
        isActive: true,
        ministryIds: [],
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'victim_uid', 'private', 'info'), {
        uid: 'victim_uid',
        email: 'victim@example.com',
        phone: '+50255551234',
        updatedAt: now,
      });

      await setDoc(doc(db, 'events', 'evt_1'), {
        title: 'Evento Dominical',
        eventType: 'Culto',
        eventDate: '2026-06-01',
        startTime: '10:00',
        endTime: '12:00',
        status: 'draft',
        notes: '',
        items: [],
        ownerId: 'op_uid',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'events', 'evt_archived'), {
        title: 'Evento Archivado',
        eventType: 'Culto',
        eventDate: '2026-05-01',
        startTime: '10:00',
        endTime: '12:00',
        status: 'archived',
        notes: '',
        items: [],
        ownerId: 'op_uid',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'auditLogs', 'log_1'), {
        userId: 'op_uid',
        actorName: 'Operador',
        action: 'LOGIN',
        entityType: 'System',
        entityId: 'op_uid',
        details: {},
        createdAt: now,
      });
      await setDoc(doc(db, 'liveBroadcast', 'current'), {
        uiTheme: 'original',
        projection: { mode: 'idle', mediaUrl: '' },
        obs: { visible: false },
        stage: { activeProfile: 'pastor' },
        audio: {},
        updatedBy: 'op_uid',
        updatedAt: now,
      });
      await setDoc(doc(db, 'bibleChapters', 'RVR1960_43_3'), {
        chapterKey: 'RVR1960_43_3',
        versionId: 'rvr1960',
        versionCode: 'RVR1960',
        bookId: 'john',
        bookOrder: 43,
        chapter: 3,
        verses: [{ verse: 16, text: 'Porque de tal manera amó Dios al mundo...' }],
        isActive: true,
        ownerId: 'op_uid',
        updatedAt: now,
      });
      await setDoc(doc(db, 'mediaAssets', 'asset_a'), {
        title: 'Asset A',
        mediaType: 'video',
        sourceType: 'local',
        url: '/uploads/a.mp4',
        mimeType: 'video/mp4',
        fileSize: 100,
        durationSec: 5,
        category: 'video',
        tags: '',
        driveFileId: '',
        youtubeId: '',
        ownerId: 'op_uid',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    });
  });

  it('runs dynamic First-Admin Bootstrap atomically once and blocks second claimer', async () => {
    await testEnv.clearFirestore();
    const firstCtx = testEnv.authenticatedContext('first_uid', {
      email: 'first@church.org',
      email_verified: true,
    });
    const firstDb = firstCtx.firestore();

    const claimBatch = writeBatch(firstDb);
    claimBatch.set(doc(firstDb, 'settings', 'public_bootstrap'), {
      key: 'public_bootstrap',
      value: 'Casa de Campeones',
      description: 'Primer administrador inicial',
      updatedBy: 'first_uid',
      updatedAt: serverTimestamp(),
    });
    claimBatch.set(doc(firstDb, 'admins', 'first_uid'), {
      uid: 'first_uid',
      email: 'first@church.org',
      createdAt: serverTimestamp(),
    });
    claimBatch.set(doc(firstDb, 'users', 'first_uid'), {
      uid: 'first_uid',
      displayName: 'Primer Admin',
      avatarUrl: '',
      roleSlug: 'admin_total',
      isActive: true,
      ministryIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(claimBatch.commit());

    // Second verified user cannot overwrite or claim initial admin
    const secondCtx = testEnv.authenticatedContext('second_uid', {
      email: 'second@church.org',
      email_verified: true,
    });
    const secondDb = secondCtx.firestore();
    await assertFails(
      setDoc(doc(secondDb, 'admins', 'second_uid'), {
        uid: 'second_uid',
        email: 'second@church.org',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(secondDb, 'users', 'second_uid'), {
        uid: 'second_uid',
        displayName: 'Segundo',
        avatarUrl: '',
        roleSlug: 'admin_total',
        isActive: true,
        ministryIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('blocks all 20 adversarial attack vectors', async () => {
    const ctxFor = (auth: { uid: string; email: string; email_verified: boolean }) =>
      testEnv.authenticatedContext(auth.uid, {
        email: auth.email,
        email_verified: auth.email_verified,
      }).firestore();

    // 1. Privilege escalation on /users/{uid} create
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[0].auth), 'users', 'attacker_uid'), {
        ...DIRTY_DOZEN_CASES[0].payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // 2. Self-promotion on /users/{uid} update
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[1].auth), 'users', 'member_uid'), {
        roleSlug: 'admin_total',
        updatedAt: serverTimestamp(),
      })
    );
    // 3. Cross-user PII get
    await assertFails(getDoc(doc(ctxFor(DIRTY_DOZEN_CASES[2].auth), 'users', 'victim_uid', 'private', 'info')));
    // 4. Private PII collection list
    await assertFails(getDocs(collection(ctxFor(DIRTY_DOZEN_CASES[3].auth), 'users', 'victim_uid', 'private')));
    // 5. Shadow ghost field injection on /songs
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[4].auth), 'songs', 'song_1'), {
        ...DIRTY_DOZEN_CASES[4].payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // 6. Unverified email spoofing
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[5].auth), 'settings', 'church_name'), {
        value: 'Hacked',
        updatedBy: 'spoof_uid',
        updatedAt: serverTimestamp(),
      })
    );
    // 7. Collaborator hijack on /liveBroadcast/current
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[6].auth), 'liveBroadcast', 'current'), {
        uiTheme: 'minimalist',
        updatedBy: 'collab_uid',
        updatedAt: serverTimestamp(),
      })
    );
    // 8. Document ID poisoning (1500-char ID)
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[7].auth), 'songs', 'a'.repeat(1500)), {
        title: 'Long ID',
        author: 'CDC',
        musicalKey: 'G',
        bpm: 72,
        category: 'adoracion',
        backgroundUrl: '',
        sections: [],
        ownerId: 'op_uid',
        isActive: true,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // 9. Owner spoofing on /events create
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[8].auth), 'events', 'evt_spoof'), {
        title: 'Spoof',
        eventType: 'Culto',
        eventDate: '2026-06-01',
        startTime: '10:00',
        endTime: '12:00',
        status: 'draft',
        notes: '',
        items: [],
        ownerId: 'someone_else',
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // 10. Immutable ownerId on /events update
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[9].auth), 'events', 'evt_1'), {
        ownerId: 'another_uid',
        updatedAt: serverTimestamp(),
      })
    );
    // 11. Archived event update bypass
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[10].auth), 'events', 'evt_archived'), {
        status: 'live',
        updatedAt: serverTimestamp(),
      })
    );
    // 12. Audit log delete
    await assertFails(deleteDoc(doc(ctxFor(DIRTY_DOZEN_CASES[11].auth), 'auditLogs', 'log_1')));
    // 13. Collaborator reading /settings/screen_access_token
    await assertFails(getDoc(doc(ctxFor(DIRTY_DOZEN_CASES[12].auth), 'settings', 'screen_access_token')));
    // 14. Non-admin listing /settings
    await assertFails(getDocs(collection(ctxFor(DIRTY_DOZEN_CASES[13].auth), 'settings')));
    // 15. Unsafe javascript: URI on /mediaAssets
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[14].auth), 'mediaAssets', 'asset_xss'), {
        ...DIRTY_DOZEN_CASES[14].payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // 16. Unsafe javascript: URL in /liveBroadcast/current
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[15].auth), 'liveBroadcast', 'current'), {
        uiTheme: 'original',
        projection: { mediaUrl: 'javascript:alert(1)' },
        obs: {},
        stage: {},
        audio: {},
        updatedBy: 'op_uid',
        updatedAt: serverTimestamp(),
      })
    );
    // 17. Non-owner wiping /bibleChapters verses
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[16].auth), 'bibleChapters', 'RVR1960_43_3'), {
        verses: [],
        isActive: false,
        updatedAt: serverTimestamp(),
      })
    );
    // 18. Suspended admin marker blocked
    await assertFails(
      updateDoc(doc(ctxFor(DIRTY_DOZEN_CASES[17].auth), 'settings', 'church_name'), {
        value: 'Takeover',
        updatedBy: 'suspended_admin_uid',
        updatedAt: serverTimestamp(),
      })
    );
    // 19. storagePath traversal on /mediaAssets
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[18].auth), 'mediaAssets', 'asset_path_inject'), {
        ...DIRTY_DOZEN_CASES[18].payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    // 20. Parent-mismatched media chunk injection
    await assertFails(
      setDoc(doc(ctxFor(DIRTY_DOZEN_CASES[19].auth), 'mediaAssets', 'asset_a', 'chunks', 'chunk_0000'), {
        ...DIRTY_DOZEN_CASES[19].payload,
        createdAt: serverTimestamp(),
      })
    );
  });
});
