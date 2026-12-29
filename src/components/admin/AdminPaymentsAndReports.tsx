import {
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Printer,
  RotateCcw,
  Send,
  Settings,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useMemo, useState, type FormEvent } from 'react';
import { FeeReceiptModal } from '../FeeReceiptModal';
import { Modal } from '../Modal';
import { SubmissionFileActionLink, SubmissionFileThumb, SubmissionFileViewer } from '../SubmissionFileLink';
import { ConfirmActionModal } from './ConfirmActionModal';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import {
  adminApprovePayment,
  adminRejectPayment,
  deleteNotificationDoc,
  generateMonthlyFeesForStudents,
  saveInstituteSettings,
  updateStudentFeeRecord,
} from '../../lib/firestoreService';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type {
  AttendanceRecord,
  ContactMessage,
  FeeRecord,
  FeeStatus,
  InstituteSettings,
  NotificationItem,
  PasswordResetRequest,
  Payment,
  Student,
} from '../../lib/types';
import { DEFAULT_MAX_AGE, DEFAULT_MIN_AGE } from '../../lib/validation';
import {
  downloadCSV,
  formatFileSize,
  formatMonthLabel,
  formatPKR,
  formatTimestamp,
  generateDocId,
  getFeeStatusMeta,
  getPaymentStatusMeta,
  isPaymentFileRef,
  isPdfFile,
} from '../../lib/utils';

export function FeesManagementSection({
  fees,
  students,
  payments,
  settings,
  selectedMonth,
  canManageFees = true,
  actor,
  onChangeMonth,
  onRefresh,
  onToast,
}: {
  fees: FeeRecord[];
  students: Student[];
  payments: Payment[];
  settings: InstituteSettings;
  selectedMonth: string;
  canManageFees?: boolean;
  actor?: AuditActor | null;
  onChangeMonth: (m: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'all' | FeeStatus>('all');
  const [generating, setGenerating] = useState(false);
  const [editingFee, setEditingFee] = useState<FeeRecord | null>(null);
  const [receiptFee, setReceiptFee] = useState<FeeRecord | null>(null);
  const [editBaseFee, setEditBaseFee] = useState('');
  const [editDiscount, setEditDiscount] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editPaid, setEditPaid] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const monthFees = fees
    .filter((f) => f.month === selectedMonth)
    .filter((f) => statusFilter === 'all' || f.status === statusFilter);

  const handleGenerate = async () => {
    if (!canManageFees) return;
    setGenerating(true);
    try {
      const res = await generateMonthlyFeesForStudents(
        students,
        selectedMonth,
        settings.dueDayOfMonth || 10
      );
      await logStaffActivity(actor, {
        action: 'fees_generated',
        targetType: 'feeRecords',
        targetId: selectedMonth,
        details: `Generated ${res.created} fee vouchers for ${formatMonthLabel(selectedMonth)} (${res.skipped} skipped).`,
      });
      onToast(
        `Generated ${res.created} fee vouchers for ${formatMonthLabel(selectedMonth)} (${res.skipped} already existed).`
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to generate monthly fees.');
    } finally {
      setGenerating(false);
    }
  };

  const openEdit = (f: FeeRecord) => {
    setEditingFee(f);
    setEditBaseFee(String(f.baseFee));
    setEditDiscount(String(f.discount));
    setEditNote(f.scholarshipNote || '');
    setEditPaid(String(f.approvedPaid));
    setEditDueDate(f.dueDate);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingFee || !canManageFees) return;
    setSavingEdit(true);
    try {
      await updateStudentFeeRecord({
        feeId: editingFee.id,
        baseFee: Number(editBaseFee) || 0,
        discount: Number(editDiscount) || 0,
        scholarshipNote: editNote,
        approvedPaid: Number(editPaid) || 0,
        dueDate: editDueDate,
      });
      await logStaffActivity(actor, {
        action: 'fee_updated',
        targetType: 'feeRecords',
        targetId: editingFee.id,
        details: `Updated fee for ${editingFee.studentName} (${editingFee.monthLabel}): base Rs. ${editBaseFee}, discount Rs. ${editDiscount}, paid Rs. ${editPaid}.`,
      });
      setEditingFee(null);
      onToast('Student monthly fee record updated.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update fee record.');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            Monthly Fees Management
          </h2>
          <p className="text-sm text-slate-600">
            Generate vouchers for {formatMonthLabel(selectedMonth)} or customize individual fees, scholarships, and waivers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => onChangeMonth(e.target.value)}
            className="px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
          />
          {canManageFees && (
            <button
              type="button"
              disabled={generating}
              onClick={handleGenerate}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg whitespace-nowrap"
            >
              {generating ? 'Generating...' : 'Generate Monthly Fees'}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'unpaid', label: 'Unpaid' },
            { id: 'partially_paid', label: 'Partially Paid' },
            { id: 'under_review', label: 'Under Review' },
            { id: 'paid', label: 'Fully Paid' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              statusFilter === tab.id
                ? 'bg-white text-[#0B192C] shadow-sm'
                : 'text-slate-600 hover:text-[#0B192C]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {monthFees.length === 0 ? (
          <p className="p-8 text-sm text-slate-500 text-center">
            No fee records match this filter for {formatMonthLabel(selectedMonth)}. Click &ldquo;Generate Monthly Fees&rdquo; to issue vouchers for all active students.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium text-right">Base Fee</th>
                  <th className="px-4 py-3 font-medium text-right">Discount</th>
                  <th className="px-4 py-3 font-medium text-right">Total</th>
                  <th className="px-4 py-3 font-medium text-right">Paid</th>
                  <th className="px-4 py-3 font-medium text-right">Remaining</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthFees.map((f) => {
                  const meta = getFeeStatusMeta(f.status);
                  return (
                    <tr key={f.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#0B192C]">{f.studentName}</p>
                        <p className="text-xs font-mono text-slate-500">{f.studentId}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatPKR(f.baseFee)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                        {f.discount > 0 ? `-${formatPKR(f.discount)}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatPKR(f.totalFee)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-800">{formatPKR(f.approvedPaid)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#0B192C]">{formatPKR(f.remainingFee)}</td>
                      <td className="px-4 py-3">
                        <span className={`text-xs font-semibold px-2 py-1 rounded border whitespace-nowrap ${meta.bg} ${meta.text} ${meta.border}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        {canManageFees && (
                          <button
                            type="button"
                            onClick={() => openEdit(f)}
                            className="text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReceiptFee(f)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-[#0B192C]"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Receipt
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Fee Modal */}
      <Modal
        open={Boolean(editingFee)}
        onClose={() => setEditingFee(null)}
        title="Adjust Student Fee & Scholarship"
        subtitle={editingFee ? `${editingFee.studentName} · ${editingFee.monthLabel}` : ''}
        size="md"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">Base Fee (PKR)</label>
              <input
                type="number"
                min={0}
                required
                value={editBaseFee}
                onChange={(e) => setEditBaseFee(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">Discount / Waiver (PKR)</label>
              <input
                type="number"
                min={0}
                required
                value={editDiscount}
                onChange={(e) => setEditDiscount(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1">Scholarship / Note</label>
            <input
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="e.g., Merit Scholarship 25%"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">Approved Paid (PKR)</label>
              <input
                type="number"
                min={0}
                required
                value={editPaid}
                onChange={(e) => setEditPaid(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">Due Date</label>
              <input
                type="date"
                required
                value={editDueDate}
                onChange={(e) => setEditDueDate(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 font-mono">
            Auto-calculated Remaining Fee:{' '}
            {formatPKR(Math.max(0, (Number(editBaseFee) || 0) - (Number(editDiscount) || 0) - (Number(editPaid) || 0)))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingFee(null)}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              {savingEdit ? 'Saving...' : 'Save Fee Record'}
            </button>
          </div>
        </form>
      </Modal>

      <FeeReceiptModal
        open={Boolean(receiptFee)}
        onClose={() => setReceiptFee(null)}
        fee={receiptFee}
        student={students.find((s) => s.studentId === receiptFee?.studentId) || null}
        payments={payments}
        contactPhone={settings.contactPhone}
        contactEmail={settings.contactEmail}
      />
    </div>
  );
}

export function PaymentVerificationSection({
  payments,
  adminUid,
  canApprovePayments = true,
  actor,
  onRefresh,
  onToast,
}: {
  payments: Payment[];
  adminUid: string;
  canApprovePayments?: boolean;
  actor?: AuditActor | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'under_review' | 'approved' | 'rejected'>('under_review');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewPayment, setPreviewPayment] = useState<Payment | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Payment | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const filtered = payments.filter((p) => filter === 'all' || p.status === filter);

  const handleApprove = async (p: Payment) => {
    if (!canApprovePayments) return;
    setBusyId(p.id);
    try {
      await adminApprovePayment({ payment: p, adminUid });
      await logStaffActivity(actor, {
        action: 'payment_approved',
        targetType: 'payments',
        targetId: p.id,
        details: `Approved ${formatPKR(p.amount)} payment (${p.transactionId}) from ${p.studentName} for ${p.monthLabel}.`,
      });
      onToast(`Payment of ${formatPKR(p.amount)} from ${p.studentName} approved and fee balance updated.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to approve payment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || !canApprovePayments) return;
    setBusyId(rejectTarget.id);
    try {
      await adminRejectPayment({ payment: rejectTarget, adminUid, reason: rejectReason });
      await logStaffActivity(actor, {
        action: 'payment_rejected',
        targetType: 'payments',
        targetId: rejectTarget.id,
        details: `Rejected ${formatPKR(rejectTarget.amount)} payment (${rejectTarget.transactionId}) from ${rejectTarget.studentName}. Reason: ${rejectReason.trim()}.`,
      });
      setRejectTarget(null);
      setRejectReason('');
      onToast('Payment rejected and student notified.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to reject payment.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            Payment Verification Queue
          </h2>
          <p className="text-sm text-slate-600">
            Review manual JazzCash and EasyPaisa screenshots before approving balances. Duplicate Transaction IDs are blocked automatically.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(['under_review', 'approved', 'rejected', 'all'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilter(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                filter === t ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-[#0B192C]'
              }`}
            >
              {t === 'under_review' ? 'Pending' : t === 'approved' ? 'Approved' : t === 'rejected' ? 'Rejected' : 'All'}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-8 text-sm text-slate-500 text-center">
            No payment submissions in this view.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Course / Month</th>
                  <th className="px-4 py-3 font-medium">Method &amp; TID</th>
                  <th className="px-4 py-3 font-medium">Screenshot</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => {
                  const meta = getPaymentStatusMeta(p.status);
                  const isPdf = isPdfFile(p.screenshotUrl, p.screenshotMimeType, p.screenshotName);
                  const hasUrl = Boolean(p.screenshotUrl && p.screenshotUrl.trim());
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-[#0B192C]">{p.studentName}</p>
                        <p className="text-xs font-mono text-slate-500">{p.studentId}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="text-slate-800">{p.courseName}</p>
                        <p className="text-xs text-slate-500">{p.monthLabel}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-slate-800">
                          {p.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'}
                        </p>
                        <p className="text-xs font-mono text-[#0B192C]">{p.transactionId}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        {!hasUrl ? (
                          <span className="inline-flex items-center px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md">
                            Missing
                          </span>
                        ) : isPdf ? (
                          <button
                            type="button"
                            onClick={() => setPreviewPayment(p)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#0B192C] bg-slate-50 border border-slate-200 hover:border-[#1D4ED8] rounded-lg"
                            title={p.screenshotName || 'View PDF receipt'}
                          >
                            <FileText className="w-4 h-4 text-[#1D4ED8]" />
                            PDF
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPreviewPayment(p)}
                            className="w-14 h-14 rounded-lg overflow-hidden border border-slate-200 hover:border-[#1D4ED8] bg-slate-50 block transition-colors"
                            title={`Click to preview ${p.screenshotName || 'payment screenshot'}`}
                          >
                            <SubmissionFileThumb
                              fileUrl={p.screenshotUrl}
                              alt={`Payment proof from ${p.studentName}`}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-bold text-[#0B192C]">
                        {formatPKR(p.amount)}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-600">
                        {p.paymentDate || formatTimestamp(p.createdAt)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`text-xs font-semibold px-2 py-1 rounded ${meta.bg} ${meta.text}`}>
                          {meta.label}
                        </span>
                        {p.rejectionReason && (
                          <p className="text-xs text-red-700 mt-1 max-w-[200px]">{p.rejectionReason}</p>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewPayment(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0B192C] border border-slate-300 hover:bg-slate-50 rounded-md"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            {isPdf ? 'View Receipt' : 'View Image'}
                          </button>
                          {hasUrl && (
                            <SubmissionFileActionLink
                              fileUrl={p.screenshotUrl}
                              fileName={p.screenshotName || 'payment_proof'}
                              mode="view"
                              title="Open uploaded file in new tab"
                              className="inline-flex items-center p-1.5 text-xs font-medium text-[#1D4ED8] border border-slate-200 hover:bg-blue-50 rounded-md"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </SubmissionFileActionLink>
                          )}
                          {canApprovePayments && p.status === 'under_review' && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => handleApprove(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => {
                                  setRejectTarget(p);
                                  setRejectReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* View Screenshot Modal */}
      <Modal
        open={Boolean(previewPayment)}
        onClose={() => setPreviewPayment(null)}
        title="Payment Proof Screenshot"
        subtitle={
          previewPayment
            ? `${previewPayment.studentName} · ${previewPayment.method.toUpperCase()} TID: ${previewPayment.transactionId} · ${formatPKR(previewPayment.amount)}`
            : ''
        }
        size="lg"
      >
        {previewPayment && (() => {
          const isPdf = isPdfFile(
            previewPayment.screenshotUrl,
            previewPayment.screenshotMimeType,
            previewPayment.screenshotName
          );
          const sourceLabel = !previewPayment.screenshotUrl
            ? 'Missing'
            : previewPayment.screenshotUrl.includes('firebasestorage.googleapis.com')
            ? 'Firebase Storage'
            : isPaymentFileRef(previewPayment.screenshotUrl)
            ? 'Cloud Firestore'
            : previewPayment.screenshotUrl.startsWith('/api/uploads/')
            ? 'Legacy Upload Server'
            : 'External URL';
          return (
            <div className="space-y-4">
              <SubmissionFileViewer
                fileUrl={previewPayment.screenshotUrl}
                fileName={previewPayment.screenshotName}
                isImage={!isPdf}
                isPdf={isPdf}
                alt={`Payment screenshot from ${previewPayment.studentName}`}
                imageClassName="max-h-[520px] mx-auto rounded-lg object-contain"
                iframeClassName="w-full h-[500px] border border-slate-200 rounded-lg bg-white"
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
                <span>
                  <strong className="text-[#0B192C]">File:</strong>{' '}
                  {previewPayment.screenshotName || 'Unnamed file'}
                </span>
                {previewPayment.screenshotMimeType && (
                  <span>
                    <strong className="text-[#0B192C]">Type:</strong>{' '}
                    {previewPayment.screenshotMimeType}
                  </span>
                )}
                {typeof previewPayment.screenshotSize === 'number' && previewPayment.screenshotSize > 0 && (
                  <span>
                    <strong className="text-[#0B192C]">Size:</strong>{' '}
                    {formatFileSize(previewPayment.screenshotSize)}
                  </span>
                )}
                <span>
                  <strong className="text-[#0B192C]">Storage:</strong> {sourceLabel}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {previewPayment.screenshotUrl ? (
                  <SubmissionFileActionLink
                    fileUrl={previewPayment.screenshotUrl}
                    fileName={previewPayment.screenshotName || 'payment_proof'}
                    mode="view"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {isPdf ? 'Open PDF in New Tab' : 'View Image in New Tab'}
                  </SubmissionFileActionLink>
                ) : (
                  <span className="text-xs text-amber-800 font-medium">
                    No file URL saved on this payment record.
                  </span>
                )}
                {canApprovePayments && previewPayment.status === 'under_review' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = previewPayment;
                        setPreviewPayment(null);
                        setRejectTarget(target);
                      }}
                      className="px-4 py-2 text-sm font-semibold text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = previewPayment;
                        setPreviewPayment(null);
                        void handleApprove(target);
                      }}
                      className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                    >
                      Approve Payment
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Reject Reason Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title="Reject Payment Proof"
        subtitle={rejectTarget ? `${rejectTarget.studentName} · TID: ${rejectTarget.transactionId}` : ''}
        size="sm"
      >
        <form onSubmit={handleReject} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
              Rejection Reason (sent to student)
            </label>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g., Screenshot is unclear or Transaction ID could not be verified."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRejectTarget(null)}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={Boolean(busyId)}
              className="px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
            >
              Confirm Rejection
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminNotificationsSection({
  students,
  fees,
  notifications,
  resetRequests,
  contactMessages,
  adminUid,
  actor,
  onRefresh,
  onToast,
}: {
  students: Student[];
  fees: FeeRecord[];
  notifications: NotificationItem[];
  resetRequests: PasswordResetRequest[];
  contactMessages: ContactMessage[];
  adminUid: string;
  actor?: AuditActor | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [target, setTarget] = useState('ALL');
  const [type, setType] = useState<'general' | 'fee' | 'assignment' | 'attendance' | 'payment'>('general');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [showArchivedNotifs, setShowArchivedNotifs] = useState(false);
  const [deleteNotifTarget, setDeleteNotifTarget] = useState<NotificationItem | null>(null);
  const [clearOldOpen, setClearOldOpen] = useState(false);
  const [notifBusy, setNotifBusy] = useState(false);

  const visibleNotifications = useMemo(() => {
    return notifications.filter((n) => (showArchivedNotifs ? Boolean(n.archived) : !n.archived));
  }, [notifications, showArchivedNotifs]);

  const oldClearableNotifications = useMemo(() => {
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    return notifications.filter((n) => {
      if (n.type === 'payment') return false; // Never delete important payment audit notifications
      const ts = n.createdAt as { toMillis?: () => number; seconds?: number } | undefined;
      const ms = typeof ts?.toMillis === 'function' ? ts.toMillis() : ts?.seconds ? ts.seconds * 1000 : 0;
      return ms > 0 && ms < cutoffMs;
    });
  }, [notifications]);

  const selectedStudentOutstanding = (() => {
    if (target === 'ALL') return null;
    const unpaid = fees
      .filter((f) => f.studentId === target && f.remainingFee > 0 && f.status !== 'paid')
      .sort((a, b) => b.month.localeCompare(a.month));
    if (unpaid.length === 0) return null;
    const totalRemaining = unpaid.reduce((sum, f) => sum + f.remainingFee, 0);
    return { latestFee: unpaid[0], totalRemaining };
  })();

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const cleanTitle = title.trim().slice(0, 140);
      const cleanMsg = message.trim().slice(0, 500);

      // For fee reminders targeting ALL, notify only active students with an outstanding balance with their exact amount
      if (type === 'fee' && target === 'ALL') {
        const activeWithDue = students
          .filter((s) => s.status === 'active' && s.authUid)
          .map((s) => {
            const unpaid = fees
              .filter((f) => f.studentId === s.studentId && f.remainingFee > 0 && f.status !== 'paid')
              .sort((a, b) => b.month.localeCompare(a.month));
            if (unpaid.length === 0) return null;
            return {
              student: s,
              latestFee: unpaid[0],
              totalRemaining: unpaid.reduce((sum, f) => sum + f.remainingFee, 0),
            };
          })
          .filter((x): x is { student: Student; latestFee: FeeRecord; totalRemaining: number } => Boolean(x));

        if (activeWithDue.length === 0) {
          onToast('No active students currently have an outstanding fee balance.');
          setSending(false);
          return;
        }

        const chunkSize = 400;
        for (let i = 0; i < activeWithDue.length; i += chunkSize) {
          const batch = writeBatch(db);
          activeWithDue.slice(i, i + chunkSize).forEach(({ student: s, latestFee, totalRemaining }) => {
            const id = generateDocId('ntf');
            const finalMessage = `${cleanMsg} Outstanding balance: ${formatPKR(totalRemaining)} (${latestFee.monthLabel}).`.slice(0, 600);
            batch.set(doc(db, 'notifications', id), {
              studentId: s.studentId,
              authUid: s.authUid,
              title: cleanTitle,
              message: finalMessage,
              type: 'fee',
              read: false,
              relatedId: latestFee.id,
              relatedType: 'fee',
              createdBy: adminUid,
              createdAt: serverTimestamp(),
            });
          });
          await batch.commit();
        }
        await logStaffActivity(actor, {
          action: 'fee_reminder_broadcast',
          targetType: 'notifications',
          details: `Sent fee reminder "${cleanTitle}" to ${activeWithDue.length} student(s) with outstanding balances.`,
        });
        setTitle('');
        setMessage('');
        onToast(`Fee reminder sent to ${activeWithDue.length} student(s) with outstanding balances.`);
        await onRefresh();
        return;
      }

      const selectedStudent = students.find((s) => s.studentId === target);
      const id = generateDocId('ntf');
      let finalMessage = cleanMsg;
      const relatedFields: { relatedId?: string; relatedType?: 'fee' | 'payment' | 'assignment' | 'general' } = {};

      if (type === 'fee' && target !== 'ALL' && selectedStudentOutstanding) {
        if (!finalMessage.toLowerCase().includes('rs.')) {
          finalMessage = `${cleanMsg} Outstanding amount: ${formatPKR(selectedStudentOutstanding.totalRemaining)}.`.slice(0, 600);
        }
        relatedFields.relatedId = selectedStudentOutstanding.latestFee.id;
        relatedFields.relatedType = 'fee';
      }

      await setDoc(doc(db, 'notifications', id), {
        studentId: target === 'ALL' ? 'ALL' : target,
        authUid: target === 'ALL' ? 'ALL' : selectedStudent?.authUid || 'UNLINKED',
        title: cleanTitle,
        message: finalMessage,
        type,
        read: false,
        ...relatedFields,
        createdBy: adminUid,
        createdAt: serverTimestamp(),
      });
      await logStaffActivity(actor, {
        action: 'notification_sent',
        targetType: 'notifications',
        targetId: id,
        details: `Sent ${type} notification "${cleanTitle}" to ${target}.`,
      });
      setTitle('');
      setMessage('');
      onToast('Notification sent successfully.');
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'notifications');
    } finally {
      setSending(false);
    }
  };

  const resolveReset = async (r: PasswordResetRequest) => {
    await updateDoc(doc(db, 'passwordResetRequests', r.id), { status: 'resolved' });
    await logStaffActivity(actor, {
      action: 'password_reset_resolved',
      targetType: 'passwordResetRequests',
      targetId: r.id,
      details: `Resolved password reset request for CNIC ${r.cnic}.`,
    });
    onToast('Password reset request marked resolved.');
    await onRefresh();
  };

  const markMessageReplied = async (m: ContactMessage) => {
    await updateDoc(doc(db, 'contactMessages', m.id), { status: 'replied' });
    await logStaffActivity(actor, {
      action: 'inquiry_replied',
      targetType: 'contactMessages',
      targetId: m.id,
      details: `Marked inquiry from ${m.name} as replied.`,
    });
    onToast('Inquiry marked as replied.');
    await onRefresh();
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <form onSubmit={handleSend} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#0B192C]">Send Notification</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Recipient</label>
            <select
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Students (Broadcast)</option>
              {students.map((s) => (
                <option key={s.id} value={s.studentId}>
                  {s.fullName} ({s.studentId})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as typeof type)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="general">General Announcement</option>
              <option value="fee">Fee Reminder</option>
              <option value="assignment">Assignment Notice</option>
              <option value="attendance">Attendance Notice</option>
              <option value="payment">Payment Update</option>
            </select>
          </div>
        </div>
        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Notification title"
          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
        />
        <textarea
          rows={3}
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Write your announcement or message..."
          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
        />
        <button
          type="submit"
          disabled={sending}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
        >
          <Send className="w-4 h-4" />
          {sending ? 'Sending...' : 'Send Notification'}
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-base font-bold text-[#0B192C] mb-3">
            Password Reset Requests ({resetRequests.filter((r) => r.status === 'pending').length} pending)
          </h3>
          {resetRequests.length === 0 ? (
            <p className="text-sm text-slate-500">No password reset requests.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-sm">
              {resetRequests.map((r) => (
                <div key={r.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono font-semibold text-[#0B192C]">{r.cnic}</p>
                    <p className="text-xs text-slate-600">{r.phone || '—'} · {r.note || 'No note'}</p>
                  </div>
                  {r.status === 'pending' ? (
                    <button
                      type="button"
                      onClick={() => resolveReset(r)}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline shrink-0"
                    >
                      Mark Resolved
                    </button>
                  ) : (
                    <span className="text-xs text-emerald-700 font-medium">Resolved</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-base font-bold text-[#0B192C] mb-3">
            Homepage Inquiries ({contactMessages.filter((m) => m.status === 'new').length} new)
          </h3>
          {contactMessages.length === 0 ? (
            <p className="text-sm text-slate-500">No contact inquiries yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-sm">
              {contactMessages.map((m) => (
                <div key={m.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[#0B192C]">{m.name} · <span className="font-mono text-xs">{m.phone}</span></p>
                    <p className="text-xs text-slate-600 mt-0.5">{m.message}</p>
                  </div>
                  {m.status === 'new' ? (
                    <button
                      type="button"
                      onClick={() => markMessageReplied(m)}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline shrink-0"
                    >
                      Mark Replied
                    </button>
                  ) : (
                    <span className="text-xs text-emerald-700 font-medium">Replied</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-[#0B192C]">
              {showArchivedNotifs ? 'Archived Announcements' : 'Recent Sent Notifications'} ({visibleNotifications.length})
            </h3>
            <p className="text-xs text-slate-500">
              Payment approval/rejection alerts are permanently protected and cannot be deleted.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowArchivedNotifs((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              {showArchivedNotifs ? 'Show Active' : 'Show Archived'}
            </button>
            <button
              type="button"
              disabled={oldClearableNotifications.length === 0}
              onClick={() => setClearOldOpen(true)}
              className="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg disabled:opacity-50"
            >
              Clear Old (&gt;30d: {oldClearableNotifications.length})
            </button>
          </div>
        </div>

        {visibleNotifications.length === 0 ? (
          <p className="py-6 text-sm text-slate-500 text-center">
            {showArchivedNotifs ? 'No archived notifications.' : 'No active notifications sent yet.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleNotifications.slice(0, 40).map((n) => (
              <div key={n.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-[#0B192C]">{n.title}</p>
                    <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                      To: {n.studentId}
                    </span>
                    <span className="text-[11px] capitalize text-slate-600 bg-blue-50 px-1.5 py-0.5 rounded">
                      {n.type}
                    </span>
                    {n.type === 'payment' && (
                      <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                        Protected Record
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={notifBusy}
                    onClick={async () => {
                      setNotifBusy(true);
                      try {
                        const nextArchived = !n.archived;
                        await updateDoc(doc(db, 'notifications', n.id), { archived: nextArchived });
                        await logStaffActivity(actor, {
                          action: nextArchived ? 'notification_archived' : 'notification_restored',
                          targetType: 'notifications',
                          targetId: n.id,
                          details: `${nextArchived ? 'Archived' : 'Restored'} notification "${n.title}".`,
                        });
                        onToast(nextArchived ? 'Announcement archived.' : 'Announcement restored.');
                        await onRefresh();
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : 'Unable to update notification.');
                      } finally {
                        setNotifBusy(false);
                      }
                    }}
                    title={n.archived ? 'Restore notification' : 'Archive announcement'}
                    className="p-1.5 text-slate-600 hover:text-amber-700 border border-slate-200 hover:bg-amber-50 rounded-lg"
                  >
                    {n.archived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                  </button>
                  {n.type !== 'payment' && (
                    <button
                      type="button"
                      disabled={notifBusy}
                      onClick={() => setDeleteNotifTarget(n)}
                      title="Delete notification"
                      className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Delete Single Notification Modal */}
      <ConfirmActionModal
        open={Boolean(deleteNotifTarget)}
        onClose={() => setDeleteNotifTarget(null)}
        title="Delete Notification"
        subtitle={deleteNotifTarget?.title}
        description={
          <p>
            Permanently delete the notification <strong>{deleteNotifTarget?.title}</strong> sent to{' '}
            <span className="font-mono">{deleteNotifTarget?.studentId}</span>?
          </p>
        }
        impactItems={[
          'Payment records and security audit logs will NOT be affected.',
          'Students will no longer see this message in their inbox.',
        ]}
        confirmLabel="Delete Notification"
        busy={notifBusy}
        onConfirm={async () => {
          if (!deleteNotifTarget) return;
          setNotifBusy(true);
          try {
            await deleteNotificationDoc(deleteNotifTarget.id);
            await logStaffActivity(actor, {
              action: 'notification_deleted',
              targetType: 'notifications',
              targetId: deleteNotifTarget.id,
              details: `Deleted ${deleteNotifTarget.type} notification "${deleteNotifTarget.title}".`,
            });
            setDeleteNotifTarget(null);
            onToast('Notification deleted.');
            await onRefresh();
          } catch (err) {
            onToast(err instanceof Error ? err.message : 'Unable to delete notification.');
          } finally {
            setNotifBusy(false);
          }
        }}
      />

      {/* Clear Old Notifications Modal */}
      <ConfirmActionModal
        open={clearOldOpen}
        onClose={() => setClearOldOpen(false)}
        title="Clear Old Notifications"
        subtitle="Older than 30 days (payment alerts excluded)"
        description={
          <p>
            This will permanently delete <strong>{oldClearableNotifications.length}</strong> old non-payment notification(s) sent more than 30 days ago.
          </p>
        }
        impactItems={[
          'Important payment notifications and security audit logs are automatically skipped and preserved.',
          'Consider archiving important announcements instead of clearing them.',
        ]}
        confirmLabel={`Clear ${oldClearableNotifications.length} Old Notification(s)`}
        requireText="DELETE"
        busy={notifBusy}
        onConfirm={async () => {
          setNotifBusy(true);
          try {
            const chunks: NotificationItem[][] = [];
            for (let i = 0; i < oldClearableNotifications.length; i += 400) {
              chunks.push(oldClearableNotifications.slice(i, i + 400));
            }
            for (const chunk of chunks) {
              const b = writeBatch(db);
              chunk.forEach((n) => b.delete(doc(db, 'notifications', n.id)));
              await b.commit();
            }
            await logStaffActivity(actor, {
              action: 'notifications_cleared',
              targetType: 'notifications',
              details: `Cleared ${oldClearableNotifications.length} old non-payment notification(s) older than 30 days.`,
            });
            setClearOldOpen(false);
            onToast(`Cleared ${oldClearableNotifications.length} old notification(s).`);
            await onRefresh();
          } catch (err) {
            onToast(err instanceof Error ? err.message : 'Unable to clear old notifications.');
          } finally {
            setNotifBusy(false);
          }
        }}
      />
    </div>
  );
}

export function ReportsSection({
  students,
  attendance,
  fees,
  payments,
  selectedMonth,
  onChangeMonth,
}: {
  students: Student[];
  attendance: AttendanceRecord[];
  fees: FeeRecord[];
  payments: Payment[];
  selectedMonth: string;
  onChangeMonth: (m: string) => void;
}) {
  const monthFees = fees.filter((f) => f.month === selectedMonth);
  const monthAttendance = attendance.filter((a) => a.month === selectedMonth);

  const reports = [
    {
      title: 'Student List Report',
      desc: `${students.length} enrolled students with IDs, courses, batches, and fee plans.`,
      action: () =>
        downloadCSV(
          `LEH_Students_${selectedMonth}.csv`,
          ['Student ID', 'Full Name', 'Father Name', 'CNIC', 'Phone', 'Course', 'Batch', 'Timing', 'Admission Date', 'Monthly Fee', 'Discount', 'Net Fee', 'Status'],
          students.map((s) => [s.studentId, s.fullName, s.fatherName, s.cnic, s.phone, s.courseName, s.batchName, s.classTiming, s.admissionDate, s.monthlyFee, s.discount, s.netMonthlyFee, s.status])
        ),
    },
    {
      title: 'Attendance Report',
      desc: `${monthAttendance.length} attendance records logged for ${formatMonthLabel(selectedMonth)}.`,
      action: () =>
        downloadCSV(
          `LEH_Attendance_${selectedMonth}.csv`,
          ['Date', 'Student ID', 'Student Name', 'Status', 'Note'],
          monthAttendance.map((a) => [a.date, a.studentId, a.studentName, a.status, a.note || ''])
        ),
    },
    {
      title: 'Fee Collection Report',
      desc: `Full monthly fee ledger for ${formatMonthLabel(selectedMonth)} (${monthFees.length} records).`,
      action: () =>
        downloadCSV(
          `LEH_Fee_Collection_${selectedMonth}.csv`,
          ['Student ID', 'Student Name', 'Course', 'Month', 'Base Fee', 'Discount', 'Total Fee', 'Approved Paid', 'Remaining Fee', 'Due Date', 'Status'],
          monthFees.map((f) => [f.studentId, f.studentName, f.courseName || '', f.monthLabel, f.baseFee, f.discount, f.totalFee, f.approvedPaid, f.remainingFee, f.dueDate, f.status])
        ),
    },
    {
      title: 'Unpaid Fees Report',
      desc: `${monthFees.filter((f) => f.status === 'unpaid').length} unpaid vouchers in ${formatMonthLabel(selectedMonth)}.`,
      action: () =>
        downloadCSV(
          `LEH_Unpaid_Fees_${selectedMonth}.csv`,
          ['Student ID', 'Student Name', 'Course', 'Total Fee', 'Remaining Fee', 'Due Date'],
          monthFees.filter((f) => f.status === 'unpaid').map((f) => [f.studentId, f.studentName, f.courseName || '', f.totalFee, f.remainingFee, f.dueDate])
        ),
    },
    {
      title: 'Partial Payment Report',
      desc: `${monthFees.filter((f) => f.status === 'partially_paid').length} partially paid accounts in ${formatMonthLabel(selectedMonth)}.`,
      action: () =>
        downloadCSV(
          `LEH_Partial_Payments_${selectedMonth}.csv`,
          ['Student ID', 'Student Name', 'Course', 'Total Fee', 'Approved Paid', 'Remaining Fee', 'Due Date'],
          monthFees.filter((f) => f.status === 'partially_paid').map((f) => [f.studentId, f.studentName, f.courseName || '', f.totalFee, f.approvedPaid, f.remainingFee, f.dueDate])
        ),
    },
    {
      title: 'Payment History Report',
      desc: `${payments.length} total manual payment submissions across all months.`,
      action: () =>
        downloadCSV(
          `LEH_Payment_History_All.csv`,
          ['Payment ID', 'Student ID', 'Student Name', 'Month', 'Method', 'Transaction ID', 'Amount', 'Date', 'Status', 'Rejection Reason'],
          payments.map((p) => [p.id, p.studentId, p.studentName, p.monthLabel, p.method, p.transactionId, p.amount, p.paymentDate, p.status, p.rejectionReason])
        ),
    },
  ];

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            Downloadable Monthly Reports
          </h2>
          <p className="text-sm text-slate-600">
            Export CSV files compatible with Microsoft Excel and Google Sheets.
          </p>
        </div>
        <input
          type="month"
          value={selectedMonth}
          onChange={(e) => onChangeMonth(e.target.value)}
          className="px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {reports.map((r) => (
          <div key={r.title} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
            <div>
              <h3 className="font-display text-base font-bold text-[#0B192C]">{r.title}</h3>
              <p className="mt-1.5 text-sm text-slate-600">{r.desc}</p>
            </div>
            <button
              type="button"
              onClick={r.action}
              className="mt-5 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
            >
              <Download className="w-4 h-4" />
              Download CSV / Excel
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function InstituteSettingsSection({
  settings,
  actor,
  onSaved,
  onToast,
}: {
  settings: InstituteSettings;
  actor?: AuditActor | null;
  onSaved: (s: InstituteSettings) => void;
  onToast: (msg: string) => void;
}) {
  const [form, setForm] = useState<InstituteSettings>(settings);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const minAge = Math.floor(Number(form.minAge ?? DEFAULT_MIN_AGE));
    const maxAge = Math.floor(Number(form.maxAge ?? DEFAULT_MAX_AGE));
    if (!Number.isFinite(minAge) || minAge < 1 || minAge > 120) {
      onToast('Minimum eligible age must be between 1 and 120.');
      return;
    }
    if (!Number.isFinite(maxAge) || maxAge < minAge || maxAge > 120) {
      onToast('Maximum eligible age must be between Minimum Age and 120.');
      return;
    }
    const normalizedForm = { ...form, minAge, maxAge };
    setSaving(true);
    try {
      await saveInstituteSettings(normalizedForm);
      await logStaffActivity(actor, {
        action: 'settings_updated',
        targetType: 'settings',
        targetId: 'institute',
        details: `Updated institute and payment account settings (${normalizedForm.instituteName}; age eligibility ${minAge}–${maxAge}).`,
      });
      onSaved(normalizedForm);
      onToast('Institute and payment account settings saved.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 animate-fade-up max-w-4xl">
      <div className="flex items-center gap-2.5 pb-4 border-b border-slate-200">
        <Settings className="w-5 h-5 text-[#1D4ED8]" />
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B192C]">
            Institute &amp; Payment Account Settings
          </h2>
          <p className="text-xs text-slate-600">
            Configure JazzCash and EasyPaisa numbers shown to students when paying monthly fees. Nothing is hardcoded.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-[#0B192C] mb-1">Institute Name</label>
          <input
            type="text"
            required
            value={form.instituteName}
            onChange={(e) => setForm({ ...form, instituteName: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#0B192C] mb-1">Student ID Prefix</label>
          <input
            type="text"
            required
            maxLength={10}
            value={form.studentIdPrefix || 'LEH'}
            onChange={(e) => setForm({ ...form, studentIdPrefix: e.target.value.toUpperCase() })}
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-[#0B192C] mb-1">Institute Motto</label>
          <input
            type="text"
            required
            value={form.motto}
            onChange={(e) => setForm({ ...form, motto: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#0B192C] mb-1">Default Monthly Fee (PKR)</label>
          <input
            type="number"
            min={0}
            required
            value={form.defaultMonthlyFee}
            onChange={(e) => setForm({ ...form, defaultMonthlyFee: Number(e.target.value) })}
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#0B192C] mb-1">Monthly Due Day (1–28)</label>
          <input
            type="number"
            min={1}
            max={28}
            required
            value={form.dueDayOfMonth}
            onChange={(e) => setForm({ ...form, dueDayOfMonth: Number(e.target.value) })}
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#0B192C] mb-1">
            Minimum Eligible Age (Years)
          </label>
          <input
            type="number"
            min={1}
            max={120}
            required
            value={form.minAge ?? DEFAULT_MIN_AGE}
            onChange={(e) => setForm({ ...form, minAge: Number(e.target.value) })}
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Applied to both Course Admission and Demo Registration forms.
          </p>
        </div>
        <div>
          <label className="block text-sm font-medium text-[#0B192C] mb-1">
            Maximum Eligible Age (Years)
          </label>
          <input
            type="number"
            min={form.minAge ?? DEFAULT_MIN_AGE}
            max={120}
            required
            value={form.maxAge ?? DEFAULT_MAX_AGE}
            onChange={(e) => setForm({ ...form, maxAge: Number(e.target.value) })}
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Must be greater than or equal to Minimum Eligible Age.
          </p>
        </div>
      </div>

      <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <h3 className="sm:col-span-2 font-display text-sm font-bold text-[#0B192C]">
          JazzCash Account Details
        </h3>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">JazzCash Account Title</label>
          <input
            type="text"
            required
            value={form.jazzCashTitle}
            onChange={(e) => setForm({ ...form, jazzCashTitle: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">JazzCash Account Number</label>
          <input
            type="text"
            required
            value={form.jazzCashNumber}
            onChange={(e) => setForm({ ...form, jazzCashNumber: e.target.value })}
            placeholder="0300-1234567"
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <h3 className="sm:col-span-2 font-display text-sm font-bold text-[#0B192C]">
          EasyPaisa Account Details
        </h3>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">EasyPaisa Account Title</label>
          <input
            type="text"
            required
            value={form.easyPaisaTitle}
            onChange={(e) => setForm({ ...form, easyPaisaTitle: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">EasyPaisa Account Number</label>
          <input
            type="text"
            required
            value={form.easyPaisaNumber}
            onChange={(e) => setForm({ ...form, easyPaisaNumber: e.target.value })}
            placeholder="0345-1234567"
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Payment Instructions</label>
          <textarea
            rows={2}
            value={form.paymentInstructions || ''}
            onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Public Contact Phone</label>
          <input
            type="text"
            required
            value={form.contactPhone}
            onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
            className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Public Contact Email</label>
          <input
            type="email"
            required
            value={form.contactEmail}
            onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Campus Address</label>
          <input
            type="text"
            value={form.address || ''}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
        >
          {saving ? 'Saving Settings...' : 'Save Institute Settings'}
        </button>
      </div>
    </form>
  );
}
