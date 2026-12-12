# Security & Architecture Walkthrough

## Security Controls Summary

| Area | Modules | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|
| Dynamic First-Admin Bootstrap | `firestore.rules`, `src/services/cloud/authBootstrap.ts` | A fixed personal email in rules bypassed standard bootstrap controls. | High | Fixed | Removed personal emails from rules/source; initial setup now atomically creates `/settings/public_bootstrap`, `/admins/{uid}`, and `/users/{uid}` only once, while active admin checks verify both `/admins/{uid}` and `/users/{uid}.isActive`. |
| Shared RBAC & Live State Sanitizers | `shared/permissions.ts`, `shared/liveSanitizers.ts`, `shared/mediaSanitizers.ts` | Role matrices, asset URL validation, and live payload sanitizers were duplicated across Fastify routes, Firebase Cloud, and Standalone mode. | High | Fixed | Centralized all role definitions, `userHasPermission`, `sanitizeAssetUrl`, `sanitizeProjectionPatch`, `sanitizeObsStylePatch`, `sanitizeAudioPatch`, and `sanitizeStageProfilePatch` into `shared/`. |
| Real-Time WebSocket Authorization | `server/realtime.ts`, `src/hooks/useMediaSocket.ts` | Unauthenticated `/ws` display clients could send control mutations or expose screen tokens in URL query params. | High | Fixed | Moved screen-key exchange into the post-open `auth` frame with typed `WsIncomingFrame`/`WsOutgoingFrame` unions and enforced `userHasPermission` on all mutating events (`projection:set`, `obs:update`, `stage:profile`, `stage:message`, `stage:timer`, `audio:command`). |
| Hardcoded Screen Tokens & Secret Exposure | `server/database.service.ts`, `src/services/standalone/seed.ts`, `src/services/cloud/adminRoutes.ts`, `firestore.rules` | Static default screen tokens (`CDC-LIVE-2026`) and broad `/settings` reads exposed screen secrets. | Critical | Fixed | Replaced static screen tokens with cryptographically random per-instance defaults, restricted `/settings` reads by key (`public_bootstrap`, `screen_lock`, `ui_theme`, `church_name`), and stored salted SHA-256 verifiers in `settings/screen_lock`. |
| Media Upload & URL Validation | `server/routes.ts`, `src/services/cloud/mediaStorage.ts`, `firestore.rules`, `storage.rules` | Disguised HTML/SVG uploads or `javascript:` URLs could slip into assets or projection backgrounds. | High | Fixed | Enforced binary magic-byte header validation across Node and Cloud uploads, blocked `image/svg+xml` uploads, and allowlisted safe `/...`, `http(s)://`, `blob:`, and raster/audio/video `data:` URIs. |
| Auth Rate Limiting & Timing Safety | `server/routes.ts`, `server/crypto.ts`, `server/auth.ts` | Login/register/bootstrap routes lacked throttling and used direct string comparisons. | High | Fixed | Added sliding-window rate limiting (`429`), `crypto.timingSafeEqual` digest comparisons (`timingSafeEqualStrings`), and persistent `0o600` local key fallback when `CDC_ENCRYPTION_KEY` is omitted. |
| Presentation Importer Hardening | `server/presentation-importer.ts`, `src/components/modules/library/PresentationsModule.tsx` | XML entity expansion, zip bombs, and path traversal could abuse PPTX/PDF imports. | High | Fixed | Disabled `processEntities`, bounded ZIP entry count (`2500`) and decompressed sizes, confined relative/output file paths, and validated `%PDF-` headers. |

## Safeguards Verified

| Area | Modules | How It Is Protected |
|---|---|---|
| Secrets & Environment Handling | `.env.example`, `src/services/firebaseClient.ts` | Server secrets remain exclusively in `process.env`; browser config uses public Firebase client identifiers without embedded admin emails. |
| SQLite Query Safety | `server/database.service.ts`, `server/routes.ts` | Queries use parameterized `better-sqlite3` prepared statements (`?` placeholders). |
| HTML & Template Rendering | `src/surfaces/*.tsx`, `src/components/**/*.tsx` | Lyrics, Bible verses, stage messages, and slides render via escaped React JSX bindings without raw HTML injection. |
| Private PII Isolation | `firestore.rules`, `src/services/cloud/authBootstrap.ts` | User email and phone numbers live strictly in `/users/{uid}/private/info` (`allow list: if false`). |
| Google Drive OAuth Storage | `src/services/googleDrive.ts` | OAuth access tokens remain in memory only (`cachedAccessToken`). |

## Verification Commands

- **TypeScript + Firestore Rules ESLint**: `npm run lint`
- **Automated Unit & Rules Suite**: `npm test` (`shared/permissions.test.ts`, `shared/liveSanitizers.test.ts`, `server/presentation-importer.test.ts`, `firestore.rules.test.ts`)
- **Live Emulator Security Suite**: `firebase emulators:exec --only firestore "npm run test:rules"`
- **CI Pipeline**: `.github/workflows/ci.yml` executes `npm ci`, `npm run lint`, `npm test`, and `npm run build` on every push and pull request.
