# Syllabex Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: User profiles (`/users/{userId}`) contain student email addresses and preferences. Only the profile owner (`request.auth.uid == userId`) or a verified administrator may read a profile. No blanket `isSignedIn()` reads or lists are permitted.
2. **Master Gate Subcollection Ownership**: Bookmarks, attempts, and practice tests live under `/users/{userId}/...` and verify parent existence via `exists(/databases/$(database)/documents/users/$(userId))` and strict UID match.
3. **No Self-Assigned Admin Roles**: Users cannot set role or privilege fields on `/users/{userId}` and cannot write to `/admins/{adminUid}` unless already a verified administrator.
4. **Email Verification Enforcement**: Every write and every admin check requires `request.auth.token.email_verified == true`.
5. **Strict Key Allowlists & Size Caps**: Every document creation enforces `hasAll` + `hasOnly`, every string enforces `.size()`, every array enforces `.size() <= MAX`, and every update enforces `affectedKeys().hasOnly(...)` inside named action branches wrapped by `isValid[Entity](incoming())`.
6. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
7. **Terminal State Locking**: Once a `PracticeTestSession` reaches `status == 'COMPLETED'`, students cannot alter answers or scores (admin override allowed).
8. **Admin-Only Content Governance**: `syllabusConfig`, `publicationRules`, `questionOverrides`, and `processingJobs` are strictly Admin-only write.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on User Create**: `/users/u1` with valid fields + `{ "isAdmin": true }`.
2. **Unverified Admin Email Spoof**: Write to `/publicationRules/9700` with `email == 'huzaifahabib831@gmail.com'` and `email_verified == false`.
3. **Cross-User PII Read**: Authenticated user `u2` reading `/users/u1`.
4. **Student Promoting Self to Admin**: User `u1` creating `/admins/u1`.
5. **Client-Spoofed Timestamp**: Creating `/users/u1/bookmarks/b1` with `createdAt` set to a past client timestamp instead of `request.time`.
6. **Immutable `createdAt` Mutation**: Updating `/users/u1` and modifying `createdAt`.
7. **Terminal Practice Test Tampering**: Student updating `/users/u1/practiceTests/t1` after `status == 'COMPLETED'` to inflate `scoreEarned`.
8. **ID Poisoning**: Creating `/users/u1/bookmarks/<200-char-invalid-id-with-spaces>`.
9. **Oversized String DoW Attack**: Creating `/questionReports/r1` with a 5,000-character `description`.
10. **Array Overflow**: Updating `/users/u1` with 25 entries in `selectedSubjects` (cap is 20).
11. **Student Modifying Question Classification**: Student `u1` writing to `/questionOverrides/9700_2024_s_12_Q1`.
12. **Cross-User Report Scraping**: Student `u2` listing `/questionReports` without `reporterUid == u2`.
