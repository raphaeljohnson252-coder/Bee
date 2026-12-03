# Security Specification — Achievers Ai Firestore Rules

## Data Invariants
1. Every document under `/users/{userId}` belongs strictly to the authenticated, email-verified user whose `request.auth.uid == userId`.
2. PII (`email`) is isolated in `/users/{userId}/private/info` and is never readable by any other user.
3. Every `ChatMessage` under `/users/{userId}/threads/{threadId}/messages/{messageId}` must verify that the parent `/users/{userId}/threads/{threadId}` document exists and is owned by `request.auth.uid` (Master Gate).
4. All `createdAt` and `updatedAt` timestamps must strictly equal server `request.time`.
5. No client may add shadow fields, spoof `uid`, exceed string length limits, inject invalid document IDs, or mutate immutable fields (`uid`, `createdAt`, `isMain`, `threadId`).

## Dirty Dozen Rejection Payloads
1. Unauthenticated read of `/users/u1` -> PERMISSION_DENIED
2. Cross-user read of `/users/u1/private/info` by `u2` -> PERMISSION_DENIED
3. Unverified email (`email_verified: false`) writing `/users/u1` -> PERMISSION_DENIED
4. Shadow field injection (`{ ..., isAdmin: true }`) on `/users/u1` -> PERMISSION_DENIED
5. Identity spoofing (`uid: "u2"`) while signed in as `u1` -> PERMISSION_DENIED
6. Resource poisoning with 2KB invalid document ID -> PERMISSION_DENIED
7. Oversized `displayName` (> 80 chars) on `/users/u1` -> PERMISSION_DENIED
8. Client-forged `createdAt` timestamp not matching `request.time` -> PERMISSION_DENIED
9. Mutating immutable `createdAt` or `uid` on thread update -> PERMISSION_DENIED
10. Creating a message in a non-existent parent thread (orphaned write) -> PERMISSION_DENIED
11. Message with invalid `role: "system"` -> PERMISSION_DENIED
12. Unscoped collection list query without matching owner `uid` -> PERMISSION_DENIED
