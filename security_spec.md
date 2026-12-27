# Security Specification — LEARN & EARN HUB

## 1. Data Invariants
1. **Default Deny**: All unmatched paths deny read and write access.
2. **Verified Admin Bootstrapping**: Admin privileges belong exclusively to verified `g.ishaq2007@gmail.com` (`email_verified == true`) or UIDs present in `/admins/{uid}`.
3. **Student PII Isolation**: `/students/{studentId}`, `/attendance/{recordId}`, `/feeRecords/{feeId}`, `/payments/{paymentId}`, and `/submissions/{submissionId}` restrict reads strictly to `isAdmin()` or the owning student (`resource.data.authUid == request.auth.uid`).
4. **No Self-Registration or Role Escalation**: Students cannot create `/students` or `/admins` documents, nor edit official fields (`monthlyFee`, `discount`, `courseId`, `batchId`, `cnic`, `status`).
5. **Payment Verification Integrity**:
   - Students can ONLY create payments with `status == 'under_review'`, `reviewedBy == ''`, `rejectionReason == ''`, tied to their own existing `feeRecord`.
   - Each payment creation must atomically create `/transactionIds/{transactionIdKey}` (checked via `existsAfter`), guaranteeing unique transaction IDs institute-wide.
   - Only `isAdmin()` can transition payments from `under_review` to `approved` or `rejected` (terminal lock blocks re-approving already approved/rejected payments).
   - Students can never modify `approvedPaid`, `remainingFee`, `totalFee`, or `discount` on `/feeRecords`.
6. **Temporal Integrity**: `createdAt` and `updatedAt` must match `request.time`; `createdAt` is immutable on update.
7. **Strict Validation**: Every create/update validates ID format (`^[a-zA-Z0-9_\-]+$`), exact key allowlists (`hasAll`/`hasOnly`), field types, and bounded string lengths.

## 2. Adversarial "Dirty Dozen" Payloads (All Rejected with PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: Request token has `email: "g.ishaq2007@gmail.com"`, `email_verified: false` reading `/students`.
2. **Student Cross-Read**: Student A (`uid_a`) attempting `get` or `list` on Student B's `/students/LEH-2026-002` or `/feeRecords`.
3. **Self-Approved Payment**: Student creates `/payments/p1` with `status: "approved"`.
4. **Duplicate Transaction ID**: Student submits `/payments/p2` reusing an existing `/transactionIds/JC123456`.
5. **Missing Transaction Lock**: Student creates `/payments/p3` without atomically creating `/transactionIds/{txKey}`.
6. **Fee Balance Tampering**: Student updates `/feeRecords/f1` changing `remainingFee: 0` or `approvedPaid: 2000`.
7. **Student Double-Approve Attempt**: Admin/user updates `/payments/p1` when `existing().status == "approved"`.
8. **Shadow Field Injection**: Update `/students/LEH-2026-001` with extra ghost key `isAdmin: true`.
9. **Self-Grading Assignment**: Student creates `/submissions/s1` with `marks: 100` or `status: "graded"`.
10. **Forged Timestamp**: Create `/payments/p4` with client-backdated `createdAt: "2020-01-01T00:00:00Z"`.
11. **ID Poisoning**: Create document at `/payments/<1500-char junk string>`.
12. **PII Leak via Password Reset**: Unauthenticated or student user attempting `list` or `get` on `/passwordResetRequests` or `/contactMessages`.
