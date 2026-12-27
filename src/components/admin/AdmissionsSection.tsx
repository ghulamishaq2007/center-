import { CheckCircle2, Eye, MessageCircle, Search, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '../Modal';
import { updateAdmissionStatus } from '../../lib/firestoreService';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type { AdmissionApplication, AdmissionStatus, Course } from '../../lib/types';
import { formatPKR } from '../../lib/utils';

const STATUS_META: Record<AdmissionStatus, { label: string; className: string }> = {
  pending: {
    label: 'Pending',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  contacted: {
    label: 'Contacted',
    className: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  approved: {
    label: 'Approved',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  rejected: {
    label: 'Rejected',
    className: 'bg-red-50 text-red-800 border-red-200',
  },
};

function toWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  return digits;
}

interface AdmissionsSectionProps {
  admissions: AdmissionApplication[];
  courses: Course[];
  canManage: boolean;
  canAddStudents: boolean;
  actor: AuditActor | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onConvertToStudent: (app: AdmissionApplication) => void;
}

export function AdmissionsSection({
  admissions,
  courses,
  canManage,
  canAddStudents,
  actor,
  onRefresh,
  onToast,
  onConvertToStudent,
}: AdmissionsSectionProps) {
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | AdmissionStatus>('ALL');
  const [selected, setSelected] = useState<AdmissionApplication | null>(null);
  const [draftStatus, setDraftStatus] = useState<AdmissionStatus>('pending');
  const [draftNote, setDraftNote] = useState('');
  const [saving, setSaving] = useState(false);

  const counts = useMemo(() => {
    return {
      total: admissions.length,
      pending: admissions.filter((a) => a.status === 'pending').length,
      contacted: admissions.filter((a) => a.status === 'contacted').length,
      approved: admissions.filter((a) => a.status === 'approved').length,
      rejected: admissions.filter((a) => a.status === 'rejected').length,
    };
  }, [admissions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return admissions.filter((a) => {
      if (courseFilter !== 'ALL' && a.courseId !== courseFilter) return false;
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.fullName.toLowerCase().includes(q) ||
        a.fatherName.toLowerCase().includes(q) ||
        a.cnic.includes(q) ||
        a.cnicDigits.includes(q) ||
        a.whatsappNumber.includes(q) ||
        a.courseName.toLowerCase().includes(q)
      );
    });
  }, [admissions, search, courseFilter, statusFilter]);

  const openDetails = (app: AdmissionApplication) => {
    setSelected(app);
    setDraftStatus(app.status);
    setDraftNote(app.adminNote || '');
  };

  const handleSaveStatus = async () => {
    if (!selected || !canManage) return;
    setSaving(true);
    try {
      await updateAdmissionStatus({
        admissionId: selected.id,
        status: draftStatus,
        adminNote: draftNote,
      });
      await logStaffActivity(actor, {
        action: 'admission_status_updated',
        targetType: 'admissions',
        targetId: selected.id,
        details: `Updated admission for ${selected.fullName} (${selected.courseName}) to ${draftStatus}.`,
      });
      const updated = { ...selected, status: draftStatus, adminNote: draftNote.trim() };
      setSelected(updated);
      onToast(`Admission status updated to ${STATUS_META[draftStatus].label}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update admission status.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Requests', value: counts.total, color: 'text-[#0B192C]' },
          { label: 'Pending', value: counts.pending, color: 'text-amber-700' },
          { label: 'Contacted', value: counts.contacted, color: 'text-[#1D4ED8]' },
          { label: 'Approved', value: counts.approved, color: 'text-emerald-700' },
          { label: 'Rejected', value: counts.rejected, color: 'text-red-700' },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">{item.label}</p>
            <p className={`mt-1 font-mono text-2xl font-bold tabular-nums ${item.color}`}>
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, father name, CNIC, WhatsApp, or course..."
            className="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 focus:border-[#1D4ED8]"
          />
        </div>
        <select
          value={courseFilter}
          onChange={(e) => setCourseFilter(e.target.value)}
          className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | AdmissionStatus)}
          className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="contacted">Contacted</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-10 text-sm text-slate-500 text-center">
            {admissions.length === 0
              ? 'No course admission requests have been submitted yet.'
              : 'No admission requests match your current filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Applicant</th>
                  <th className="px-4 py-3 font-medium">Selected Course</th>
                  <th className="px-4 py-3 font-medium">CNIC / B-Form</th>
                  <th className="px-4 py-3 font-medium">WhatsApp</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((app) => {
                  const meta = STATUS_META[app.status] || STATUS_META.pending;
                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#0B192C]">{app.fullName}</p>
                        <p className="text-xs text-slate-500">S/D of {app.fatherName}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-slate-800 font-medium">{app.courseName}</p>
                        <p className="text-xs font-mono text-slate-500">
                          {formatPKR(app.courseFee)}/mo
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">{app.cnic}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">
                        {app.whatsappNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded border ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                          {app.convertedStudentId && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" />
                              {app.convertedStudentId}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openDetails(app)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-100 rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View
                          </button>
                          {canAddStudents &&
                            app.status === 'approved' &&
                            !app.convertedStudentId && (
                              <button
                                type="button"
                                onClick={() => onConvertToStudent(app)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                                Convert
                              </button>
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

      {/* Admission Details Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="Admission Application Details"
        subtitle={selected ? `${selected.fullName} · ${selected.courseName}` : undefined}
        size="lg"
      >
        {selected && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div>
                <p className="text-xs text-slate-500">Student Full Name</p>
                <p className="font-semibold text-[#0B192C]">{selected.fullName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Father Name</p>
                <p className="font-medium text-[#0B192C]">{selected.fatherName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">CNIC / B-Form Number</p>
                <p className="font-mono text-[#0B192C]">{selected.cnic}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">WhatsApp Number</p>
                <p className="font-mono text-[#0B192C]">{selected.whatsappNumber}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Selected Course</p>
                <p className="font-medium text-[#0B192C]">{selected.courseName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Monthly Course Fee</p>
                <p className="font-mono font-semibold text-[#0B192C]">
                  {formatPKR(selected.courseFee)}/mo
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Education</p>
                <p className="text-[#0B192C]">{selected.education}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Submitted On</p>
                <p className="font-mono text-xs text-[#0B192C]">
                  {selected.createdAt &&
                  typeof selected.createdAt === 'object' &&
                  'toDate' in selected.createdAt &&
                  typeof (selected.createdAt as { toDate: () => Date }).toDate === 'function'
                    ? (selected.createdAt as { toDate: () => Date })
                        .toDate()
                        .toLocaleDateString('en-PK', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })
                    : '—'}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-slate-500">Address</p>
                <p className="text-[#0B192C]">{selected.address || 'Not provided'}</p>
              </div>
              {selected.convertedStudentId && (
                <div className="sm:col-span-2 pt-2 border-t border-slate-200">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    Converted to Student Account: <span className="font-mono">{selected.convertedStudentId}</span>
                  </span>
                </div>
              )}
            </div>

            {canManage && (
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Application Status
                    </label>
                    <select
                      value={draftStatus}
                      onChange={(e) => setDraftStatus(e.target.value as AdmissionStatus)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="pending">Pending</option>
                      <option value="contacted">Contacted</option>
                      <option value="approved">Approved</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Admin Note (internal)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={draftNote}
                    onChange={(e) => setDraftNote(e.target.value)}
                    placeholder="Optional follow-up or verification note..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <a
                href={`https://wa.me/${toWhatsAppDigits(selected.whatsappNumber)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
              >
                <MessageCircle className="w-4 h-4" />
                Chat Applicant
              </a>
              <div className="flex flex-wrap items-center gap-2">
                {canAddStudents &&
                  selected.status === 'approved' &&
                  !selected.convertedStudentId && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selected;
                        setSelected(null);
                        onConvertToStudent(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                    >
                      <UserPlus className="w-4 h-4" />
                      Convert to Student
                    </button>
                  )}
                {canManage && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveStatus}
                    className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                  >
                    {saving ? 'Saving...' : 'Save Status'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
