import { Printer } from 'lucide-react';
import type { FeeRecord, Payment, Student } from '../lib/types';
import {
  INSTITUTE_MOTTO,
  INSTITUTE_NAME,
  formatPKR,
  formatTimestamp,
  getFeeStatusMeta,
} from '../lib/utils';
import { BrandMark } from './BrandMark';
import { Modal } from './Modal';

export function FeeReceiptModal({
  open,
  onClose,
  fee,
  student,
  payments,
  contactPhone,
  contactEmail,
}: {
  open: boolean;
  onClose: () => void;
  fee: FeeRecord | null;
  student?: Student | null;
  payments: Payment[];
  contactPhone?: string;
  contactEmail?: string;
}) {
  if (!fee) return null;
  const statusMeta = getFeeStatusMeta(fee.status);
  const feePayments = payments.filter((p) => p.feeId === fee.id);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Official Fee Receipt"
      subtitle={`${fee.monthLabel} · ${fee.studentId}`}
      size="lg"
    >
      <div className="border border-slate-200 rounded-lg p-6 bg-white print-sheet">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <BrandMark className="w-10 h-10 shrink-0" />
            <div>
              <h3 className="font-display text-lg font-extrabold tracking-tight text-[#0B192C]">
                {INSTITUTE_NAME}
              </h3>
              <p className="text-xs text-slate-600">{INSTITUTE_MOTTO}</p>
            </div>
          </div>
          <div className="sm:text-right text-xs text-slate-600">
            <p className="font-mono font-semibold text-[#0B192C]">
              Receipt Ref: {fee.id}
            </p>
            <p className="mt-0.5">Billing Month: {fee.monthLabel}</p>
            <p className="mt-0.5">Due Date: {fee.dueDate}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-5 border-b border-slate-200 text-sm">
          <div>
            <p className="text-xs font-medium text-slate-500">Student Name</p>
            <p className="font-semibold text-[#0B192C] mt-0.5">{fee.studentName}</p>
            {student?.fatherName && (
              <p className="text-xs text-slate-600 mt-0.5">
                Father Name: {student.fatherName}
              </p>
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Student ID &amp; Course</p>
            <p className="font-mono font-semibold text-[#0B192C] mt-0.5">{fee.studentId}</p>
            <p className="text-xs text-slate-600 mt-0.5">
              {fee.courseName || student?.courseName || '—'}
              {fee.batchName || student?.batchName ? ` · ${fee.batchName || student?.batchName}` : ''}
            </p>
          </div>
        </div>

        <div className="py-5 border-b border-slate-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                <th className="pb-2 font-medium">Description</th>
                <th className="pb-2 font-medium text-right">Amount (PKR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="py-2.5 text-slate-700">Monthly Tuition Fee ({fee.monthLabel})</td>
                <td className="py-2.5 text-right font-mono tabular-nums text-[#0B192C]">
                  {formatPKR(fee.baseFee)}
                </td>
              </tr>
              {fee.discount > 0 && (
                <tr>
                  <td className="py-2.5 text-slate-700">
                    Discount / Scholarship
                    {fee.scholarshipNote ? ` (${fee.scholarshipNote})` : ''}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-emerald-700">
                    -{formatPKR(fee.discount)}
                  </td>
                </tr>
              )}
              <tr className="font-semibold">
                <td className="py-2.5 text-[#0B192C]">Total Payable Fee</td>
                <td className="py-2.5 text-right font-mono tabular-nums text-[#0B192C]">
                  {formatPKR(fee.totalFee)}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 text-emerald-800">Approved Payments Received</td>
                <td className="py-2.5 text-right font-mono tabular-nums text-emerald-800">
                  {formatPKR(fee.approvedPaid)}
                </td>
              </tr>
              <tr className="font-bold">
                <td className="py-3 text-[#0B192C]">Remaining Balance</td>
                <td className="py-3 text-right font-mono tabular-nums text-[#0B192C]">
                  {formatPKR(fee.remainingFee)}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="mt-3 flex items-center justify-between text-sm">
            <span className="text-slate-600">Current Fee Status</span>
            <span className={`font-semibold px-2.5 py-1 rounded-md border ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}>
              {statusMeta.label}
            </span>
          </div>
        </div>

        {feePayments.length > 0 && (
          <div className="py-4 border-b border-slate-200">
            <h4 className="text-xs font-semibold text-slate-500 mb-2">
              Submitted Transactions
            </h4>
            <div className="space-y-1.5 text-xs">
              {feePayments.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
                  <span>
                    {p.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'} ·{' '}
                    <span className="font-mono">{p.transactionId}</span> ·{' '}
                    {p.paymentDate || formatTimestamp(p.createdAt)}
                  </span>
                  <span className="font-mono tabular-nums font-medium">
                    {formatPKR(p.amount)} ({p.status.replace('_', ' ')})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {contactPhone || ''} {contactEmail ? `· ${contactEmail}` : ''}
          </span>
          <span>Computer-generated receipt · {INSTITUTE_NAME}</span>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-end gap-3 no-print">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
        >
          Close
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
        >
          <Printer className="w-4 h-4" />
          Print Receipt
        </button>
      </div>
    </Modal>
  );
}
