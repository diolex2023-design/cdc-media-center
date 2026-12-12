# CDC Media Center — Security Specification

## 1. Data Invariants
1. **Identity & Privilege Isolation**: No user may self-assign `admin_total` or any privileged role (`admin_limitado`, `moderador`, `pastor`, `lider_ministerio`, `operador_audiovisual`) on `/users/{userId}` creation or update; self-registration is strictly restricted to `roleSlug == 'colaborador'` and `isActive == true`. Only `isAdmin()` may modify `roleSlug`, `isActive`, or `/admins/{userId}`, except during the one-time **Dynamic First-Admin Bootstrap** when `/settings/public_bootstrap` does not yet exist (`needsBootstrap == true`) and an authenticated verified user claims the initial `admin_total` slot atomically.
2. **No Hardcoded Personal Emails**: Neither `firestore.rules`, `storage.rules`, nor client/server source code embeds personal email addresses for administrative bypass. Admin authority derives strictly from active `/admins/{uid}` membership verified alongside `/users/{uid}.isActive == true`.
3. **Verified Identity**: All writes and private reads require `request.auth != null && request.auth.token.email_verified == true`.
4. **PII Split Isolation**: User emails and phone numbers reside strictly in `/users/{userId}/private/info` (`allow list: if false; allow get: if isOwner(userId) || isAdmin()`). Public `/users/{userId}` directory documents never store PII.
5. **Master Gate Integrity**: Presentation slides under `/presentations/{presentationId}/slides/{slideId}` and media chunks under `/mediaAssets/{assetId}/chunks/{chunkId}` verify parent document existence via `get()`/`exists()`/`existsAfter()` and enforce matching parent IDs.
6. **Anti-Update-Gap & Strict Keys**: Every collection invokes its `isValid*()` helper on both `create` and `update`, enforcing strict key allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update), string size bounds, and immutable `ownerId` / `createdAt`.
7. **Temporal Integrity & Terminal State Locking**: `createdAt == request.time` on create, `updatedAt == request.time` on update, and archived events (`status == 'archived'`) cannot be modified unless `isAdmin()`.
8. **Non-PII Live Broadcast**: `/liveBroadcast/current` contains only projection/OBS/stage/audio display state (zero PII), forbids `list`, restricts `get` strictly to `docId == 'current'`, and restricts writes to verified operators/admins.

## 2. The "Dirty Dozen" Attack Payloads
1. **Privilege Escalation on Signup (`/users/{uid}` create)**: Payload with `roleSlug: 'admin_total'` by non-admin user -> MUST be `PERMISSION_DENIED`.
2. **Self-Promotion via Profile Update (`/users/{uid}` update)**: Non-admin updating own `roleSlug` or `isActive` -> MUST be `PERMISSION_DENIED`.
3. **PII Scraping (`/users/{otherUid}/private/info` get)**: Non-admin reading another user's private info -> MUST be `PERMISSION_DENIED`.
4. **PII Collection List (`/users/{uid}/private` list)**: Any list attempt on private subcollection -> MUST be `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection (`/songs/{id}` create/update)**: Including extra field `isVerified: true` or `adminOverride: true` -> MUST be `PERMISSION_DENIED`.
6. **Email Spoofing (`email_verified: false`)**: Authenticated token with `email_verified: false` -> MUST be `PERMISSION_DENIED`.
7. **Unverified Operator Write (`/liveBroadcast/current` update)**: `colaborador` user attempting to hijack live projection -> MUST be `PERMISSION_DENIED`.
8. **ID Poisoning (`/songs/{1500_char_id}` create)**: Oversized or invalid-char document ID -> MUST be `PERMISSION_DENIED`.
9. **Owner Spoofing (`/events/{id}` create)**: Setting `ownerId` to a different UID -> MUST be `PERMISSION_DENIED`.
10. **Immutable Field Tampering (`/events/{id}` update)**: Changing `ownerId` or `createdAt` during update -> MUST be `PERMISSION_DENIED`.
11. **Terminal State Bypass (`/events/{archivedId}` update)**: Non-admin updating an `archived` event -> MUST be `PERMISSION_DENIED`.
12. **Client Timestamp / Audit Forgery (`/auditLogs/{id}` update/delete or spoofed `createdAt`)**: Mutating or deleting audit logs or sending client-forged `createdAt` -> MUST be `PERMISSION_DENIED`.

## 3. Automated Verification
- Static + unit verification: `npm run lint && npm test`
- Live Firestore Emulator attack suite: `firebase emulators:exec --only firestore "npm run test:rules"`
- Production Firebase Console checks: Authorized Domains configured for Vercel/local origins, Web API Key restricted by HTTP referrer, and Firestore/Storage deployed without open test rules.
