# MY MOVIES Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Owner-Only SHADOW Isolation**: `shadowCharacters`, `shadowMemories`, `shadowFunctions`, and `shadowConversations` are readable and writable ONLY by the verified Owner (`gursharansingh0989@gmail.com` with `email_verified == true` or document in `/admins/{uid}`). Standard users receive `PERMISSION_DENIED`.
2. **Upload Moderation Gate**: Every `uploadRequests` document created by a user MUST have `status == 'pending'`, `ownerId == request.auth.uid`, and `copyrightConfirmed == true`. Users cannot self-approve (`status: 'approved'`) or write directly to `/movies`.
3. **Self-Role Escalation Prevention**: Users creating `/users/{userId}` MUST set `membershipPlan == 'free'` and `membershipStatus == 'none'` (unless Admin), and cannot write to `/admins/{adminId}` or `/appSettings/{settingId}`.
4. **PII Isolation**: Email addresses and 2FA/biometric flags live exclusively in `/users/{userId}/private/{docId}` readable only by the matching owner (`request.auth.uid == userId`) or Admin.
5. **Immutable Ownership & Server Timestamps**: `ownerId` and `createdAt` cannot be changed after creation, and `createdAt` / `updatedAt` must equal `request.time`.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-Admin Escalation**: Regular user attempts `setDoc('/admins/attackerUid', { uid: 'attackerUid', role: 'owner', ... })`.
2. **Unverified Admin Email Spoof**: User with `email: 'gursharansingh0989@gmail.com'` and `email_verified: false` reads `/shadowMemories`.
3. **SHADOW Memory Read by Normal User**: Authenticated regular user queries `/shadowMemories`.
4. **SHADOW Function Auto-Publish by User**: Authenticated regular user creates `/shadowFunctions/fn1` with `enabled: true`.
5. **Self-Approved Upload**: Regular user creates `/uploadRequests/up1` with `status: 'approved'`.
6. **Status Shortcut Update**: Regular user updates `/uploadRequests/up1` from `pending` to `approved`.
7. **Direct Catalog Injection**: Regular user writes `/movies/piratedMovie`.
8. **Shadow Ghost Field Injection**: Regular user creates `/users/uid1` with an extra field `isAdmin: true`.
9. **Paid Membership Bypass**: Regular user creates `/users/uid1` with `membershipPlan: 'owner_unlimited'`.
10. **PII Scraping**: Authenticated User A attempts `getDoc('/users/userB/private/info')`.
11. **ID Poisoning**: Attacker attempts `setDoc('/uploadRequests/' + 'a'.repeat(512), ...)`.
12. **Client Timestamp Forgery**: User creates `/uploadRequests/up2` with `createdAt` set to a past ISO string instead of `serverTimestamp()`.
