# Security Summary

**Reviewed Files**: 19
**Issues Resolved**: 16

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Real-Time WebSocket Authorization | `server/realtime.ts` | 864 | Public or view-only WebSocket clients on `/ws` could mutate the global `stage:profile` state without operator credentials. | High | Fixed | Enforced `userHasPermission(actor, 'stage', 'operate')` in `stage:profile` handling while keeping local musician switching UI-local when unauthenticated in `StageDisplaySurface.tsx`. |
| Hardcoded Default Screen Keys | `server/database.service.ts` | 1294 | Default `screen_access_token` seeded with static string `'CDC-LIVE-2026'` across SQLite and standalone browser initialization (`vercelStandalone.ts:594`), and fallback checks accepted static defaults. | Critical | Fixed | Replaced static `'CDC-LIVE-2026'` defaults with cryptographically random per-instance secrets, removed static fallback tokens in `server/routes.ts` and `server/realtime.ts`, and migrated cloud screen-lock verification to salted SHA-256 verifiers (`settings/screen_lock`). |
| Secret & Admin Token Exposure in Firestore | `firestore.rules` | 534 | Any active authenticated member (`colaborador`) could `get`/`list` arbitrary `/settings/{settingKey}` documents including `screen_access_token`, and `firebaseCloud.ts` stored and compared plaintext screen secrets in Firestore. | Critical | Fixed | Restricted `settings` reads so public surfaces only read `public_bootstrap` and hashed `screen_lock`, active members only read `ui_theme` and `church_name`, and `list`/secrets remain admin-only; masked secret values (`••••••••`) and stored salted SHA-256 verifiers instead of plaintext secrets in `firebaseCloud.ts`. |
| Suspended Admin & Self-Demotion Drift | `firestore.rules` | 45 | `admins/{uid}` marker granted full `isAdmin()` privileges even after an administrator's `users/{uid}.isActive` was set to `false`, and `firebaseCloud.ts` could leave `users/{uid}` out of sync with `admins/{uid}`. | High | Fixed | Added `isAdminActive()` check inside `isAdmin()` so inactive admin profiles immediately lose administrative privileges, and blocked `admin_total` self-demotion in `PUT /api/users/:id/role`. |
| Unrestricted Media URLs & SVG/Script URIs | `firestore.rules` | 93 | URL fields across `songs`, `presentations`, `slides`, `mediaAssets`, `liveBroadcast`, `users`, and `resolveAssetUrl()` accepted arbitrary schemes such as `javascript:` or `data:image/svg+xml`. | High | Fixed | Added strict `isSafeMediaUrl()` validation in `firestore.rules` and matching `sanitizeCloudAssetUrl()` / `resolveAssetUrl()` allowlists in `firebaseCloud.ts` and `api.ts` allowing only relative `/...` (non-`//`), `http(s)://`, `blob:` (client previews), and safe raster/audio/video base64 data URIs. |
| Auth Rate Limiting & Enumeration Hints | `server/routes.ts` | 193 | `/api/auth/login`, `/api/auth/register`, and `/api/auth/bootstrap` lacked brute-force throttling, and `/api/auth/bootstrap-status` exposed `hasEnvPasscode`. | High | Fixed | Added a sliding-window IP/route rate limiter (`12` attempts per `15` minutes) returning HTTP `429` and removed `hasEnvPasscode` disclosure from `/api/auth/bootstrap-status`. |
| Credential Comparison Timing & Key Persistence | `server/crypto.ts` | 45 | Passcode and screen-token checks used direct `!==` string comparisons; server encryption fell back to an ephemeral in-memory key if `CDC_ENCRYPTION_KEY` was unset, invalidating stored encrypted settings across restarts. | Medium | Fixed | Added SHA-256 + `crypto.timingSafeEqual` helper (`timingSafeEqualStrings`) across `server/auth.ts`, `server/routes.ts`, and `server/realtime.ts`, and persisted a `0o600` local fallback server secret alongside `CDC_DB_PATH` when `CDC_ENCRYPTION_KEY` is omitted. |
| WebSocket URL Token/Key Exposure & Unbounded Live Payloads | `src/hooks/useMediaSocket.ts` | 108 | WebSocket connections sent `screenKey` (and previously could attach credentials) in URL query strings, and `realtime.ts` / `firebaseCloud.ts` merged raw `projection:set`, `obs:update`, `audio:command`, and `stage:message_ack` payloads unboundedly. | Medium | Fixed | Moved screen-key transmission strictly into the post-open `{ event: 'auth' }` frame with a `4.5s` auth deadline, added `allowlisted` patch sanitizers matching `shared/types.ts` on server and cloud dispatchers, and capped `stage:message_ack` arrays and field lengths. |
| File Upload & Google Drive MIME Spoofing | `server/routes.ts` | 131 | `/api/media/upload`, `/api/drive/cache`, and `fileToCloudDataUrl` trusted extension or browser-supplied MIME strings without validating binary headers or blocking `image/svg+xml`. | High | Fixed | Added `bufferMatchesMediaMagicBytes` / `fileMatchesMediaMagicBytes` on the server and `fileBytesMatchCloudMedia` in `firebaseCloud.ts`, rejecting spoofed HTML/SVG/XML/executable payloads disguised as media. |
| Presentation Importer XML & ZIP Bombs | `server/presentation-importer.ts` | 41 | Fast XML parsers allowed entity expansion (`processEntities` default `true`), ZIP extraction lacked entry-count / decompressed-size limits, `resolveZipRelativePath` could step above root, and PDF imports lacked header checks or write path confinement. | High | Fixed | Disabled XML entity processing (`processEntities: false`), enforced `assertSafeZipArchive` (`2500` entries / `180 MB` cap server-side, `2500` entries / `50 MB` XML cap client-side), confined ZIP/output paths with `path.resolve` + `UPLOADS_DIR + path.sep`, and validated `%PDF-` signatures. |
| Unvalidated Media URL Creation & YouTube Thumbnails | `server/routes.ts` | 1221 | `POST /api/media/url` stored unvalidated strings directly, and YouTube search routes forwarded upstream thumbnail URLs without HTTPS scheme verification. | Medium | Fixed | Validated `POST /api/media/url` with `MediaUrlCreateSchema` (`Zod`) and `isSafeAssetUrl`, and constrained returned YouTube thumbnail URLs in both `server/routes.ts` and `api/media/youtube/search.ts` to `^https://`. |
| Unsanitized Internal Server Errors | `server.ts` | 26 | Uncaught route/SQLite exceptions could bubble Fastify default error payloads containing internal file paths or database driver text. | Low | Fixed | Added a Fastify `setErrorHandler` that preserves `4xx` validation/multipart errors while returning generic error messages for `5xx` server failures. |
| Client-Side Cloud RBAC & Bible Integrity | `src/services/firebaseCloud.ts` | 315 | Mutating cloud routes relied solely on UI hiding and Firestore rules without service-layer role assertions, and non-owner operators could shrink/archive shared `bibleChapters`. | Medium | Fixed | Added `assertCloudPermission` checks across mutating `handleCloudApiRequest` endpoints and `dispatchCloudLiveEvent`, and tightened `bibleChapters` update rules so non-owner operators can only preserve/append active verses. |
| Fail-Open Screen Lock & Unchecked Map Growth | `firestore.rules` | 206 | Standalone `subscribeStandaloneLive` bypassed key verification if `requireToken` was enabled with an empty key, and Firestore rules left nested maps (`permissions`, `canvasData`, `style`, `details`, `liveBroadcast`) without key-count bounds. | Low | Fixed | Enforced fail-closed key validation in `subscribeStandaloneLive` and `subscribeCloudLive`, and added strict `.keys().size()` limits across all nested Firestore maps. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Environment Handling | `.env.example`, `src/services/firebaseClient.ts` | Server secrets (`JWT_SECRET`, `CDC_ENCRYPTION_KEY`, `CDC_ADMIN_PASSCODE`, `YOUTUBE_API_KEY`) stay strictly server-side (`process.env`); browser config uses only public client identifiers. |
| SQLite Query Safety | `server/database.service.ts`, `server/routes.ts` | Database queries use parameterized `better-sqlite3` prepared statements (`?` placeholders) rather than string interpolation. |
| HTML & Template Rendering | `src/surfaces/*.tsx`, `src/components/**/*.tsx` | Lyrics, Bible verses, stage messages, and presentation slides render through escaped React JSX bindings without HTML injection sinks. |
| Private PII Isolation | `firestore.rules`, `src/services/firebaseCloud.ts` | User email and phone metadata live under `/users/{userId}/private/info`, accessible exclusively to the owning user or an active administrator. |
| Google Drive OAuth Token Storage | `src/services/googleDrive.ts` | OAuth access tokens remain strictly in-memory (`cachedAccessToken`) and are never written to `localStorage` or `sessionStorage`. |

---

## PoC Verification

### Unauthenticated Stage Profile Hijack via WebSocket
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Role Authorization on Real-Time Command |
| Impact | High |
| Affected File | `server/realtime.ts:864` |
| Test Scenario | Unauthenticated `/stage` or `/projection` WebSocket client sends `{"event":"stage:profile","payload":{"activeProfile":"produccion"}}` |

#### How It Was Fixed
Added a server-side `userHasPermission(client.user, 'stage', 'operate')` check before applying or broadcasting `stage:profile` updates, matching all other privileged live control events.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated socket client sends `stage:profile` event over `/ws` | Parsed in `server/realtime.ts` switch handler |
| 2 | Reaches `case 'stage:profile'` at `server/realtime.ts:864` | Evaluates `userHasPermission(client.user, 'stage', 'operate')` |
| 3 | `client.user` is `null` or lacks `'stage':'operate'` permission | **Handled Safely** — mutation is rejected and not broadcast |

---

### Secret Token Read & Plaintext Leak via Settings
#### Summary
| Field | Value |
|---|---|
| Issue Type | Overly Broad Firestore Read Rule & Plaintext Secret Storage |
| Impact | Critical |
| Affected File | `firestore.rules:534`, `src/services/firebaseCloud.ts:1388` |
| Test Scenario | Non-admin user with `colaborador` role attempts `getDoc(doc(db, 'settings', 'screen_access_token'))` or `getDocs(collection(db, 'settings'))` |

#### How It Was Fixed
Restricted `/settings/{settingKey}` reads in `firestore.rules` so public callers can only `get` `public_bootstrap` and `screen_lock`, active members can `get` `ui_theme` and `church_name`, and only active `admin_total` users can `list` or read `screen_access_token`. Updated `firebaseCloud.ts` to mask secret keys as `'••••••••'` and verify screen locks against a salted SHA-256 verifier stored inside `settings/screen_lock`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Non-admin member calls `getDoc` on `settings/screen_access_token` | Request evaluated by Firestore Security Rules |
| 2 | Reaches rule at `firestore.rules:534-538` | `settingKey` is not in `['public_bootstrap', 'screen_lock']`, not in `['ui_theme', 'church_name']`, and `isAdmin()` is `false` |
| 3 | Rule evaluation finishes | **Handled Safely** — Firestore returns `PERMISSION_DENIED`; even on `settings/screen_lock`, only `{ required, verifier }` (`v1:<salt>:<sha256>`) exists |

---

### Spoofed Media Upload & Scriptable SVG Rejection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unrestricted File Upload & Scriptable URI Scheme |
| Impact | High |
| Affected File | `server/routes.ts:131`, `src/services/firebaseCloud.ts:1245`, `firestore.rules:93` |
| Test Scenario | Attacker renames `<html><script>alert(1)</script></html>` to `banner.png` or uploads `image/svg+xml` and attempts to write `javascript:alert(1)` into `mediaAssets` |

#### How It Was Fixed
Implemented binary magic-byte header validation on both Node (`bufferMatchesMediaMagicBytes`) and Cloud (`fileBytesMatchCloudMedia`) upload pipelines, blocked `image/svg+xml` MIME types, and added scheme allowlisting in `firestore.rules` (`isSafeMediaUrl`), `firebaseCloud.ts` (`sanitizeCloudAssetUrl`), and `api.ts` (`resolveAssetUrl`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Disguised file `banner.png` containing HTML tags is submitted to `/api/media/upload` | Arrives at `server/routes.ts:1169` / `firebaseCloud.ts:1245` |
| 2 | Header bytes `0x3C 0x68 0x74 0x6D` (`<htm`) checked against PNG signature `0x89 0x50 0x4E 0x47` | Magic-byte check returns `false`; temp file unlinked on server and HTTP `400` returned |
| 3 | Direct Firestore write of `javascript:alert(1)` in `mediaAssets.url` checked at `firestore.rules:237` | **Handled Safely** — rejected by `isSafeMediaUrl(data.url, true)` |

---

### PPTX Zip Bomb & Path Traversal Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | XML Entity Expansion & Archive Path Traversal |
| Impact | High |
| Affected File | `server/presentation-importer.ts:41` |
| Test Scenario | Malicious `.pptx` containing `../../etc/passwd` XML target path, DTD entity expansion payload, or `> 2,500` archive entries |

#### How It Was Fixed
Disabled XML entity parsing (`processEntities: false`), constrained relative ZIP path resolution against `..` traversal, added `assertSafeZipArchive` limits before extracting entries, and verified destination write paths stay inside `UPLOADS_DIR`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malicious `.pptx` is uploaded to `/api/presentations/import` | Loaded by `JSZip.loadAsync` |
| 2 | Checked by `assertSafeZipArchive(zip)` at `server/presentation-importer.ts:534` and `XMLParser` with `processEntities: false` | Excessive entries/bytes throw immediately; entity expansion disabled |
| 3 | Any extracted output path validated against `UPLOADS_DIR + path.sep` | **Handled Safely** — traversal and resource exhaustion blocked |
