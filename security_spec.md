# Security Spec — Forex Client Database & Rules

## 1. Data Invariants
- Every client document under `/users/{userId}` and its subcollections (`private`, `robotConfig`, `operations`) is strictly bound to `request.auth.uid == userId` with verified email (`request.auth.token.email_verified == true`).
- PII (`email`) is isolated in `/users/{userId}/private/info` and never exposed to non-owners.
- Client `uid` and `createdAt` fields are immutable on update, and timestamps match `request.time`.
- Every operation record in `/users/{userId}/operations/{operationId}` is append-only (no destructive client tampering of closed outcome/PnL).
- Array fields (`activeIntelligenceIds`, `activeIntelligences`) are strictly capped (`size() <= 16`) and type-checked.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write to `/users/uid1`.
2. Verified user A reading `/users/uidB/private/info` (PII leak).
3. Unverified email user attempting profile or config write (`email_verified == false`).
4. Shadow field injection (`isAdmin: true`, `balanceOverride: 99999`) on `UserPublic` or `RobotConfigDoc`.
5. Oversized ID injection (`>128` chars or special characters) in `/users/{id}`.
6. Spoofing `uid` inside `RobotConfigDoc` (`uid: "victim"`).
7. Mutating `createdAt` on `UserPublic` update.
8. Updating closed `TradeOperationDoc` `pnlUsd` or `outcome` (terminal state lock).
9. Injecting `activeIntelligenceIds` array larger than 16 items.
10. Setting `stakeUsd <= 0` or `stakeUsd > 50000` in `RobotConfigDoc`.
11. Unbounded list query on `/users` without ownership.
12. Fake client timestamp (`createdAt: "2020-01-01"`) instead of `request.time`.
