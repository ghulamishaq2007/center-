import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Search,
  UserCheck,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useMemo, useState, type FormEvent } from 'react';
import { Modal } from '../Modal';
import { SubmissionFileThumb } from '../SubmissionFileLink';
import { auth, db } from '../../lib/firebase';
import { resolvePasswordResetEndpoint } from '../../lib/passwordVault';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type { PasswordResetRequest, Student } from '../../lib/types';
import { cleanCnicDigits, formatTimestamp, isValidStudentPhotoUrl, maskCnic } from '../../lib/utils';

export function AdminResetPasswordModal({
  open,
  onClose,
  student,
  resetRequest,
  adminUid,
  actor,
  onCompleted,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  student: Student | null;
  resetRequest?: PasswordResetRequest | null;
  adminUid: string;
  actor?: AuditActor | null;
  onCompleted: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedPassword, setSavedPassword] = useState('');
  const [copied, setCopied] = useState(false);

  const handleClose = () => {
    setError('');
    setSavedPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setCopied(false);
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!student || busy) return;
    setError('');
    setSavedPassword('');

    const trimmedPwd = newPassword.trim();
    const trimmedConfirm = confirmPassword.trim();

    if (trimmedPwd.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (trimmedPwd.length > 128) {
      setError('New password must be 128 characters or fewer.');
      return;
    }
    if (!/[A-Za-z]/.test(trimmedPwd) || !/\d/.test(trimmedPwd)) {
      setError('For better security, include both letters and numbers in the new password.');
      return;
    }
    if (trimmedPwd !== trimmedConfirm) {
      setError('New Password and Confirm New Password do not match.');
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again as the Owner/Super Admin before updating a student password.');
      return;
    }

    setBusy(true);
    const endpoint = resolvePasswordResetEndpoint();
    try {
      const token = await user.getIdToken();

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          studentId: student.studentId,
          authUid: student.authUid,
          cnicDigits: student.cnicDigits,
          mode: 'custom',
          customPassword: trimmedPwd,
          permanent: true,
          requestId: resetRequest?.id,
        }),
      });

      const rawText = await response.text();
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      let payload: { temporaryPassword?: string; updated?: boolean; error?: string } | null = null;
      if (rawText.trim() && contentType.includes('application/json')) {
        try {
          payload = JSON.parse(rawText) as {
            temporaryPassword?: string;
            updated?: boolean;
            error?: string;
          };
        } catch {
          payload = null;
        }
      }

      if (!response.ok) {
        if (response.status === 404 && !payload?.error) {
          // Diagnose whether the function itself is missing or only the netlify.toml rewrite failed
          try {
            const probeRes = await fetch(
              '/.netlify/functions/admin-reset-student-password?health=1',
              { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' }
            );
            const probeType = (probeRes.headers.get('content-type') || '').toLowerCase();
            if (probeRes.ok && probeType.includes('application/json')) {
              const probeData = (await probeRes.json()) as {
                function?: string;
                configured?: boolean;
                missingEnv?: string[];
              };
              if (probeData.function === 'admin-reset-student-password') {
                setError(
                  `Rewrite not applied: the function IS deployed and running at /.netlify/functions/admin-reset-student-password, but the /api/admin/students/reset-password rewrite in netlify.toml is not active on this deploy.${
                    probeData.configured === false && probeData.missingEnv?.length
                      ? ` Also missing Firebase env var(s): ${probeData.missingEnv.join(', ')}.`
                      : ''
                  } Redeploy with the latest netlify.toml.`
                );
                return;
              }
            }
          } catch {
            // Fall through to generic not-deployed diagnostic
          }
          setError(
            'Function not deployed (HTTP 404): neither /api/admin/students/reset-password nor /.netlify/functions/admin-reset-student-password responded as a Netlify Function. Verify the production branch has the latest netlify/functions/admin-reset-student-password.ts (without config.path) and netlify.toml, then trigger "Clear cache and deploy site".'
          );
          return;
        }
        if (contentType.includes('text/html')) {
          setError(
            'Rewrite not applied: /api/admin/students/reset-password returned HTML instead of JSON. Ensure the API rewrite in netlify.toml appears before the /* SPA fallback and redeploy.'
          );
          return;
        }
        if ((response.status === 502 || response.status === 504) && !payload?.error) {
          setError(
            `Function runtime failure (HTTP ${response.status}): admin-reset-student-password failed to start or timed out. Check Netlify → Logs → Functions → admin-reset-student-password and confirm NODE_VERSION=22 is set.`
          );
          return;
        }
        setError(payload?.error || `Password update failed (HTTP ${response.status}).`);
        return;
      }

      if (contentType.includes('text/html')) {
        setError(
          'Rewrite not applied: /api/admin/students/reset-password served the web app HTML page instead of the Netlify Function. Ensure netlify.toml routes /api/admin/students/reset-password before /* and redeploy.'
        );
        return;
      }

      if (!payload?.updated && !payload?.temporaryPassword) {
        setError('Server did not confirm the Firebase Authentication password update. No changes were applied.');
        return;
      }

      setSavedPassword(trimmedPwd);
      setNewPassword('');
      setConfirmPassword('');

      if (resetRequest) {
        await updateDoc(doc(db, 'passwordResetRequests', resetRequest.id), {
          status: 'resolved',
          studentId: student.studentId,
          studentName: student.fullName,
          resetActionAt: serverTimestamp(),
          resetActionBy: adminUid,
          resetActionByName: actor?.name || actor?.email || 'Owner Admin',
          resolvedAt: serverTimestamp(),
          resolvedBy: adminUid,
          resolvedByName: actor?.name || actor?.email || 'Owner Admin',
        });
      }

      // Authoritative audit log (without password) is written server-side by Firebase Admin SDK
      onToast(`Password updated successfully for ${student.fullName}.`);
      await onCompleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('failed to fetch') || err instanceof TypeError) {
        setError(
          `Network or CORS error calling ${endpoint} (Failed to fetch). On Netlify, leave VITE_API_BASE_URL empty so requests use the same-origin Netlify Function (/api/admin/students/reset-password), verify the latest deploy includes netlify/functions/admin-reset-student-password.ts, and redeploy.`
        );
      } else {
        setError(msg || 'Unable to reach the trusted password management backend.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Manage Student Password"
      subtitle={student ? `${student.fullName} (${student.studentId})` : ''}
      size="md"
    >
      {student && (
        <div className="space-y-4 text-sm">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-2.5">
            <div className="flex items-center gap-3">
              {isValidStudentPhotoUrl(student.photoUrl) ? (
                <div className="w-12 h-12 rounded-full overflow-hidden border border-slate-300 bg-white shrink-0">
                  <SubmissionFileThumb
                    fileUrl={student.photoUrl}
                    alt={student.fullName}
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-12 h-12 rounded-full bg-[#0B192C] text-white text-sm font-bold flex items-center justify-center shrink-0">
                  {student.fullName.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-bold text-[#0B192C] truncate">{student.fullName}</p>
                <p className="font-mono text-slate-600">Student ID: {student.studentId}</p>
                <p>
                  <strong className="text-[#0B192C]">CNIC / B-Form:</strong>{' '}
                  <span className="font-mono">{maskCnic(student.cnic)}</span>
                </p>
                <p>
                  <strong className="text-[#0B192C]">Registered Mobile:</strong>{' '}
                  <span className="font-mono">{student.phone}</span>
                </p>
              </div>
            </div>
            <p className="text-slate-500 pt-1 border-t border-slate-200">
              Owner/Super Admin sets the student&rsquo;s login password directly in Firebase Authentication. Passwords are never saved in Firestore, Reports, or activity logs.
            </p>
          </div>

          {!savedPassword ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#0B192C] mb-1.5">
                    New Password (min 8 characters, letters &amp; numbers)
                  </label>
                  <div className="relative">
                    <input
                      type={showPasswords ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password for student"
                      autoComplete="new-password"
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswords((prev) => !prev)}
                      aria-label={showPasswords ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {showPasswords ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#0B192C] mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <div className="flex items-start gap-2.5 p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4ED8]" />
                <span>
                  This password becomes the student&rsquo;s active login password until changed again by the Owner/Super Admin. Students cannot change their own passwords.
                </span>
              </div>

              {error && (
                <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg leading-relaxed">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                >
                  <KeyRound className="w-4 h-4" />
                  {busy ? 'Saving...' : 'Save New Password'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                <div className="flex items-center gap-2 text-emerald-800 font-semibold text-sm">
                  <CheckCircle2 className="w-4 h-4" />
                  Password Updated Successfully
                </div>
                <p className="text-xs text-emerald-800">
                  The student&rsquo;s Firebase Authentication password has been updated. Copy this password now to share it with the student — it is not stored in Firestore or activity logs and will disappear when you close this popup.
                </p>
                <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-lg px-3 py-2">
                  <span className="font-mono text-sm font-bold text-[#0B192C] select-all">
                    {savedPassword}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(savedPassword);
                      setCopied(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy Password'}
                  </button>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#0B192C] hover:bg-slate-800 rounded-lg"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function AdminPasswordResetsSection({
  resetRequests,
  students,
  adminUid,
  actor,
  canResetPassword,
  onViewStudent,
  onRefresh,
  onToast,
}: {
  resetRequests: PasswordResetRequest[];
  students: Student[];
  adminUid: string;
  actor?: AuditActor | null;
  canResetPassword: boolean;
  onViewStudent: (s: Student) => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [filter, setFilter] = useState<'pending' | 'resolved' | 'all'>('pending');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<{
    student: Student;
    request: PasswordResetRequest;
  } | null>(null);

  const studentByCnic = useMemo(() => {
    const map = new Map<string, Student>();
    students.forEach((s) => {
      if (s.cnicDigits) map.set(s.cnicDigits, s);
      map.set(cleanCnicDigits(s.cnic), s);
    });
    return map;
  }, [students]);

  const enriched = useMemo(() => {
    return [...resetRequests]
      .sort((a, b) => {
        const ta =
          a.createdAt && typeof a.createdAt === 'object' && 'toMillis' in a.createdAt
            ? (a.createdAt as { toMillis: () => number }).toMillis()
            : 0;
        const tb =
          b.createdAt && typeof b.createdAt === 'object' && 'toMillis' in b.createdAt
            ? (b.createdAt as { toMillis: () => number }).toMillis()
            : 0;
        return tb - ta;
      })
      .map((r) => {
        const digits = cleanCnicDigits(r.cnic);
        const matchedStudent =
          (r.studentId && students.find((s) => s.studentId === r.studentId)) ||
          studentByCnic.get(digits) ||
          null;
        return { request: r, student: matchedStudent };
      });
  }, [resetRequests, studentByCnic, students]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ request: r, student: s }) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      const name = (s?.fullName || r.studentName || '').toLowerCase();
      const phone = (r.phone || s?.phone || '').toLowerCase();
      const sid = (s?.studentId || r.studentId || '').toLowerCase();
      return name.includes(q) || phone.includes(q) || sid.includes(q) || r.cnic.includes(q);
    });
  }, [enriched, filter, search]);

  const pendingCount = resetRequests.filter((r) => r.status === 'pending').length;

  const handleMarkResolved = async (r: PasswordResetRequest, matchedStudent: Student | null) => {
    setBusyId(r.id);
    try {
      await updateDoc(doc(db, 'passwordResetRequests', r.id), {
        status: 'resolved',
        resolvedAt: serverTimestamp(),
        resolvedBy: adminUid,
        resolvedByName: actor?.name || actor?.email || 'Admin',
        ...(matchedStudent
          ? {
              studentId: matchedStudent.studentId,
              studentName: matchedStudent.fullName,
            }
          : {}),
      });
      await logStaffActivity(actor, {
        action: 'password_reset_resolved',
        targetType: 'passwordResetRequests',
        targetId: r.id,
        details: `Marked password reset request resolved for ${matchedStudent ? `${matchedStudent.fullName} (${matchedStudent.studentId})` : maskCnic(r.cnic)}.`,
      });
      onToast('Password reset request marked as resolved.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update request status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            Password Reset Requests
          </h2>
          <p className="text-sm text-slate-600">
            Review student forgot-password requests ({pendingCount} pending). CNIC numbers are masked for privacy and passwords are never stored in plaintext.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(['pending', 'resolved', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                filter === tab
                  ? 'bg-white text-[#0B192C] shadow-sm'
                  : 'text-slate-600 hover:text-[#0B192C]'
              }`}
            >
              {tab === 'pending' ? `Pending (${pendingCount})` : tab === 'resolved' ? 'Resolved' : 'All'}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-blue-50/70 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-900">
        <div className="flex items-start gap-2.5">
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4ED8]" />
          <p>
            Resetting a student&rsquo;s Firebase Authentication password directly from the Admin Panel requires the trusted server-side Firebase Admin SDK backend. You can still review requests, view matched student profiles, and mark requests resolved here.
          </p>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by student name, ID, or mobile..."
          className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-8 text-sm text-slate-500 text-center">
            No password reset requests match this view.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Student Name</th>
                  <th className="px-4 py-3 font-medium">CNIC / B-Form</th>
                  <th className="px-4 py-3 font-medium">Registered Mobile</th>
                  <th className="px-4 py-3 font-medium">Request Date &amp; Time</th>
                  <th className="px-4 py-3 font-medium">Status &amp; History</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(({ request: r, student: s }) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3.5">
                      {s ? (
                        <div>
                          <p className="font-semibold text-[#0B192C]">{s.fullName}</p>
                          <p className="text-xs font-mono text-slate-500">{s.studentId}</p>
                        </div>
                      ) : r.studentName ? (
                        <div>
                          <p className="font-semibold text-[#0B192C]">{r.studentName}</p>
                          <p className="text-xs font-mono text-slate-500">{r.studentId || '—'}</p>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500 italic">
                          Not matched to loaded student
                        </span>
                      )}
                      {r.note && (
                        <p className="text-xs text-slate-600 mt-1 max-w-[240px]">{r.note}</p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#0B192C]">
                      {maskCnic(r.cnic)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-slate-700">
                      {r.phone || s?.phone || '—'}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                      {formatTimestamp(r.createdAt)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded ${
                          r.status === 'pending'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {r.status === 'pending' ? 'Pending' : 'Resolved'}
                      </span>
                      {Boolean(r.resetActionAt) && (
                        <p className="text-[11px] text-slate-500 mt-1">
                          Reset: {formatTimestamp(r.resetActionAt)}
                          {r.resetActionByName ? ` · ${r.resetActionByName}` : ''}
                        </p>
                      )}
                      {Boolean(r.resolvedAt) && (
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Resolved: {formatTimestamp(r.resolvedAt)}
                          {r.resolvedByName ? ` · ${r.resolvedByName}` : ''}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {s && (
                          <button
                            type="button"
                            onClick={() => onViewStudent(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0B192C] border border-slate-300 hover:bg-slate-50 rounded-md"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Student
                          </button>
                        )}
                        {s && canResetPassword && (
                          <button
                            type="button"
                            onClick={() => setResetTarget({ student: s, request: r })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            Reset Password
                          </button>
                        )}
                        {r.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => void handleMarkResolved(r, s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            {busyId === r.id ? 'Saving...' : 'Mark as Resolved'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AdminResetPasswordModal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        student={resetTarget?.student || null}
        resetRequest={resetTarget?.request || null}
        adminUid={adminUid}
        actor={actor}
        onCompleted={onRefresh}
        onToast={onToast}
      />
    </div>
  );
}
