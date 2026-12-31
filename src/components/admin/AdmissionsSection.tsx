import {
  Archive,
  CheckCircle2,
  Eye,
  MessageCircle,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '../Modal';
import {
  SubmissionFileActionLink,
  SubmissionFileThumb,
  SubmissionFileViewer,
} from '../SubmissionFileLink';
import { ConfirmActionModal } from './ConfirmActionModal';
import { PhotoVerificationControls } from './PhotoVerificationControls';
import {
  deleteAdmissionDoc,
  updateAdmissionDetails,
  updateAdmissionStatus,
} from '../../lib/firestoreService';
import { getPhotoStatusMeta } from '../../lib/photoVerification';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type {
  AdmissionApplication,
  AdmissionStatus,
  Batch,
  Course,
  PhotoVerificationStatus,
} from '../../lib/types';
import { cleanCnicDigits, formatPKR, isValidStudentPhotoUrl } from '../../lib/utils';
import { formatDobDisplay, resolveDisplayAge } from '../../lib/validation';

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
  archived: {
    label: 'Archived',
    className: 'bg-slate-100 text-slate-700 border-slate-300',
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
  batches: Batch[];
  canManage: boolean;
  canAddStudents: boolean;
  canDelete: boolean;
  isOwner: boolean;
  actor: AuditActor | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onConvertToStudent: (app: AdmissionApplication) => void;
}

export function AdmissionsSection({
  admissions,
  courses,
  batches,
  canManage,
  canAddStudents,
  canDelete,
  isOwner,
  actor,
  onRefresh,
  onToast,
  onConvertToStudent,
}: AdmissionsSectionProps) {
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL' | AdmissionStatus>('ACTIVE');
  const [photoFilter, setPhotoFilter] = useState<'ALL' | PhotoVerificationStatus>('ALL');

  // Detail & Edit modal state
  const [selected, setSelected] = useState<AdmissionApplication | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftFather, setDraftFather] = useState('');
  const [draftPhone, setDraftPhone] = useState('');
  const [draftEducation, setDraftEducation] = useState('');
  const [draftAddress, setDraftAddress] = useState('');
  const [draftStatus, setDraftStatus] = useState<AdmissionStatus>('pending');
  const [draftNote, setDraftNote] = useState('');
  const [draftCourseId, setDraftCourseId] = useState('');
  const [draftBatchId, setDraftBatchId] = useState('');
  const [draftClassDays, setDraftClassDays] = useState('');
  const [draftClassTiming, setDraftClassTiming] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<AdmissionApplication | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Full-size photo preview modal state
  const [fullPhotoApp, setFullPhotoApp] = useState<AdmissionApplication | null>(null);

  const courseScopedAdmissions = useMemo(
    () => admissions.filter((a) => (a.registrationType || 'course') === 'course'),
    [admissions]
  );

  const counts = useMemo(() => {
    return {
      total: courseScopedAdmissions.filter((a) => a.status !== 'archived').length,
      pending: courseScopedAdmissions.filter((a) => a.status === 'pending').length,
      approved: courseScopedAdmissions.filter((a) => a.status === 'approved').length,
      rejected: courseScopedAdmissions.filter((a) => a.status === 'rejected').length,
      archived: courseScopedAdmissions.filter((a) => a.status === 'archived').length,
    };
  }, [courseScopedAdmissions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return courseScopedAdmissions.filter((a) => {
      if (courseFilter !== 'ALL' && a.courseId !== courseFilter) return false;
      if (statusFilter === 'ACTIVE' && a.status === 'archived') return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'ACTIVE' && a.status !== statusFilter) return false;
      if (photoFilter !== 'ALL') {
        const effPhoto = a.photoStatus || 'pending_review';
        if (effPhoto !== photoFilter) return false;
      }
      if (!q) return true;
      const cnicRaw = a.cnic || '';
      const cnicNorm = cleanCnicDigits(a.cnicDigits || cnicRaw);
      return (
        (a.fullName || '').toLowerCase().includes(q) ||
        (a.fatherName || '').toLowerCase().includes(q) ||
        cnicRaw.includes(q) ||
        (qDigits.length > 0 && cnicNorm.includes(qDigits)) ||
        (a.whatsappNumber || '').includes(q) ||
        (a.courseName || '').toLowerCase().includes(q)
      );
    });
  }, [courseScopedAdmissions, search, courseFilter, statusFilter, photoFilter]);

  const courseBatchesForDraft = useMemo(
    () => batches.filter((b) => b.courseId === draftCourseId),
    [batches, draftCourseId]
  );

  const selectedDraftBatch = useMemo(
    () => batches.find((b) => b.id === draftBatchId) || null,
    [batches, draftBatchId]
  );

  const handleDraftCourseChange = (nextCourseId: string) => {
    setDraftCourseId(nextCourseId);
    const matching = batches.filter((b) => b.courseId === nextCourseId);
    const nextBatch = matching[0] || null;
    setDraftBatchId(nextBatch?.id || '');
    setDraftClassDays(nextBatch?.days || '');
    setDraftClassTiming(nextBatch?.timing || '');
  };

  const handleDraftBatchChange = (nextBatchId: string) => {
    setDraftBatchId(nextBatchId);
    const match = batches.find((b) => b.id === nextBatchId);
    if (match) {
      setDraftClassDays(match.days || '');
      setDraftClassTiming(match.timing || '');
    } else {
      setDraftClassDays('');
      setDraftClassTiming('');
    }
  };

  const getDraftAssignmentPayload = (app: AdmissionApplication) => {
    const course = courses.find((c) => c.id === draftCourseId);
    const batch = batches.find((b) => b.id === draftBatchId);
    return {
      courseId: course?.id || app.courseId,
      courseName: course?.title || app.courseName,
      courseFee: course ? course.defaultFee : app.courseFee,
      batchId: batch?.id || '',
      batchName: batch?.name || '',
      classDays: draftClassDays.trim(),
      classTiming: draftClassTiming.trim(),
    };
  };

  const openDetails = (app: AdmissionApplication, startEdit = false) => {
    setSelected(app);
    setEditMode(startEdit);
    setDraftName(app.fullName);
    setDraftFather(app.fatherName);
    setDraftPhone(app.whatsappNumber);
    setDraftEducation(app.education);
    setDraftAddress(app.address || '');
    setDraftStatus(app.status);
    setDraftNote(app.adminNote || '');

    const initialCourseId = app.courseId || '';
    const matchingBatches = batches.filter((b) => b.courseId === initialCourseId);
    const matchedBatch =
      (app.batchId && matchingBatches.find((b) => b.id === app.batchId)) ||
      (app.batchId ? batches.find((b) => b.id === app.batchId) : undefined) ||
      matchingBatches[0];

    setDraftCourseId(initialCourseId);
    setDraftBatchId(matchedBatch?.id || '');
    setDraftClassDays(app.classDays ?? matchedBatch?.days ?? '');
    setDraftClassTiming(app.classTiming ?? matchedBatch?.timing ?? '');
  };

  const handleQuickStatus = async (app: AdmissionApplication, nextStatus: AdmissionStatus, label: string) => {
    if (!canManage) return;
    setSaving(true);
    try {
      const assignment =
        selected?.id === app.id && nextStatus === 'approved'
          ? getDraftAssignmentPayload(app)
          : null;
      await updateAdmissionStatus({
        admissionId: app.id,
        status: nextStatus,
        adminNote: selected?.id === app.id ? draftNote : app.adminNote,
        ...(assignment || {}),
      });
      await logStaffActivity(actor, {
        action: `admission_${nextStatus}`,
        targetType: 'admissions',
        targetId: app.id,
        details: assignment?.batchName
          ? `${label} admission request for ${app.fullName} (${assignment.courseName} · ${assignment.batchName}).`
          : `${label} admission request for ${app.fullName} (${app.courseName}).`,
      });
      if (selected?.id === app.id) {
        setSelected({
          ...app,
          status: nextStatus,
          adminNote: draftNote.trim(),
          ...(assignment || {}),
        });
        setDraftStatus(nextStatus);
      }
      onToast(
        assignment?.batchName
          ? `Admission for ${app.fullName} approved (${assignment.batchName}).`
          : `Admission for ${app.fullName} marked as ${STATUS_META[nextStatus].label}.`
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update admission status.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveChanges = async () => {
    if (!selected || !canManage) return;
    if (draftName.trim().length < 2 || draftFather.trim().length < 2) {
      onToast('Student name and father name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const assignment = getDraftAssignmentPayload(selected);
      await updateAdmissionDetails({
        admissionId: selected.id,
        fullName: draftName,
        fatherName: draftFather,
        whatsappNumber: draftPhone,
        education: draftEducation,
        address: draftAddress,
        status: draftStatus,
        adminNote: draftNote,
        ...assignment,
      });
      await logStaffActivity(actor, {
        action: 'admission_updated',
        targetType: 'admissions',
        targetId: selected.id,
        details: `Edited admission details for ${draftName.trim()} (${assignment.courseName}${assignment.batchName ? ` · ${assignment.batchName}` : ''}) — status: ${draftStatus}.`,
      });
      setSelected({
        ...selected,
        fullName: draftName.trim(),
        fatherName: draftFather.trim(),
        whatsappNumber: draftPhone.trim(),
        education: draftEducation.trim(),
        address: draftAddress.trim(),
        status: draftStatus,
        adminNote: draftNote.trim(),
        ...assignment,
      });
      setEditMode(false);
      onToast('Admission record updated.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save admission changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await deleteAdmissionDoc(deleteTarget.id);
      await logStaffActivity(actor, {
        action: 'admission_deleted',
        targetType: 'admissions',
        targetId: deleteTarget.id,
        details: `Permanently deleted admission request for ${deleteTarget.fullName} (CNIC: ${deleteTarget.cnic}, Course: ${deleteTarget.courseName}).`,
      });
      if (selected?.id === deleteTarget.id) setSelected(null);
      setDeleteTarget(null);
      onToast(`Admission application for ${deleteTarget.fullName} deleted.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to delete admission record.');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {(
          [
            { label: 'Active Requests', value: counts.total, color: 'text-[#0B192C]', filter: 'ACTIVE' },
            { label: 'Pending', value: counts.pending, color: 'text-amber-700', filter: 'pending' },
            { label: 'Approved', value: counts.approved, color: 'text-emerald-700', filter: 'approved' },
            { label: 'Rejected', value: counts.rejected, color: 'text-red-700', filter: 'rejected' },
            { label: 'Archived', value: counts.archived, color: 'text-slate-600', filter: 'archived' },
          ] as const
        ).map((item) => {
          const isActive = statusFilter === item.filter;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => setStatusFilter(item.filter)}
              className={`bg-white border rounded-xl p-4 text-left transition-colors ${
                isActive
                  ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">{item.label}</p>
              <p className={`mt-1 font-mono text-2xl font-bold tabular-nums ${item.color}`}>
                {item.value}
              </p>
            </button>
          );
        })}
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
          onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'ALL' | AdmissionStatus)}
          className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ACTIVE">Active (Hide Archived)</option>
          <option value="ALL">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="contacted">Contacted</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="archived">Archived</option>
        </select>
        <select
          value={photoFilter}
          onChange={(e) => setPhotoFilter(e.target.value as 'ALL' | PhotoVerificationStatus)}
          className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Photo States</option>
          <option value="flagged">Flagged for Review</option>
          <option value="pending_review">Pending Photo Review</option>
          <option value="reupload_requested">New Photo Requested</option>
          <option value="approved">Photo Approved</option>
          <option value="rejected">Photo Rejected</option>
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
                  <th className="px-4 py-3 font-medium">Photo</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((app) => {
                  const meta = STATUS_META[app.status] || STATUS_META.pending;
                  const photoMeta = getPhotoStatusMeta(app.photoStatus);
                  const canDeleteApp = isOwner || (canDelete && !app.convertedStudentId);
                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {isValidStudentPhotoUrl(app.photoUrl) ? (
                            <button
                              type="button"
                              onClick={() => setFullPhotoApp(app)}
                              title="View full-size picture"
                              className="w-10 h-10 rounded-full overflow-hidden border border-slate-200 bg-slate-100 shrink-0 hover:ring-2 hover:ring-blue-300"
                            >
                              <SubmissionFileThumb
                                fileUrl={app.photoUrl}
                                alt={app.fullName}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-[#0B192C] text-white text-xs font-bold flex items-center justify-center shrink-0">
                              {app.fullName.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-[#0B192C]">{app.fullName}</p>
                            <p className="text-xs text-slate-500">S/D of {app.fatherName}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-slate-800 font-medium">{app.courseName}</p>
                        <p className="text-xs font-mono text-slate-500">
                          {formatPKR(app.courseFee)}/mo
                        </p>
                        {(app.batchName || app.classDays || app.classTiming) && (
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {[app.batchName, app.classDays, app.classTiming].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">{app.cnic}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">
                        {app.whatsappNumber}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${photoMeta.className}`}
                        >
                          {photoMeta.label}
                        </span>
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
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetails(app, false)}
                            title="View details"
                            className="p-1.5 text-slate-600 hover:text-[#0B192C] border border-slate-200 hover:bg-slate-100 rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openDetails(app, true)}
                              title="Edit admission"
                              className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-blue-50 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManage && app.status !== 'archived' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickStatus(app, 'archived', 'Archived')}
                              title="Archive admission"
                              className="p-1.5 text-slate-600 hover:text-amber-700 border border-slate-200 hover:bg-amber-50 rounded-lg"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManage && app.status === 'archived' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickStatus(app, 'pending', 'Restored')}
                              title="Restore admission"
                              className="p-1.5 text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-lg"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canAddStudents &&
                            (app.registrationType || 'course') === 'course' &&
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
                          {canDeleteApp && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(app)}
                              title="Delete duplicate application"
                              className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

      {/* Admission Details / Edit Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={editMode ? 'Edit Admission Application' : 'Admission Application Details'}
        subtitle={selected ? `${selected.fullName} · ${selected.courseName}` : undefined}
        size="lg"
      >
        {selected && (
          <div className="space-y-5">
            {editMode && canManage ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Father Name</label>
                  <input
                    type="text"
                    value={draftFather}
                    onChange={(e) => setDraftFather(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">WhatsApp Number</label>
                  <input
                    type="tel"
                    value={draftPhone}
                    onChange={(e) => setDraftPhone(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Education</label>
                  <input
                    type="text"
                    value={draftEducation}
                    onChange={(e) => setDraftEducation(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Address</label>
                  <input
                    type="text"
                    value={draftAddress}
                    onChange={(e) => setDraftAddress(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <PhotoVerificationControls
                  application={selected}
                  canManage={canManage}
                  actor={actor}
                  onViewFullSize={(app) => setFullPhotoApp(app)}
                  onUpdated={(patch) => setSelected((prev) => (prev ? { ...prev, ...patch } : prev))}
                  onRefresh={onRefresh}
                  onToast={onToast}
                />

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
                  <p className="text-xs text-slate-500">Date of Birth</p>
                  <p className="font-mono text-[#0B192C]">
                    {selected.dateOfBirth ? formatDobDisplay(selected.dateOfBirth) : 'Not recorded'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Age</p>
                  <p className="font-mono font-semibold text-[#0B192C]">
                    {(() => {
                      const age = resolveDisplayAge(selected.dateOfBirth, selected.age);
                      return age !== null ? `${age} years` : '—';
                    })()}
                  </p>
                </div>
                {selected.emergencyContact && (
                  <div>
                    <p className="text-xs text-slate-500">Emergency Contact</p>
                    <p className="font-mono text-[#0B192C]">{selected.emergencyContact}</p>
                  </div>
                )}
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
                {(selected.batchName || selected.classDays || selected.classTiming) && (
                  <>
                    <div>
                      <p className="text-xs text-slate-500">Assigned Batch</p>
                      <p className="font-medium text-[#0B192C]">{selected.batchName || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Class Days &amp; Timing</p>
                      <p className="font-medium text-[#0B192C]">
                        {[selected.classDays, selected.classTiming].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                  </>
                )}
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
              </div>
            )}

            {canManage && (
              <div className="space-y-4 border-t border-slate-200 pt-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-[#0B192C]">
                      Course &amp; Batch Assignment
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Select the course and batch before approving. Saved class days and timing fill in automatically.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Course
                      </label>
                      <select
                        value={draftCourseId}
                        onChange={(e) => handleDraftCourseChange(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Select course...</option>
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Batch
                      </label>
                      <select
                        value={draftBatchId}
                        onChange={(e) => handleDraftBatchChange(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">
                          {courseBatchesForDraft.length === 0
                            ? 'No batches for this course'
                            : 'Select batch...'}
                        </option>
                        {courseBatchesForDraft.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Class Days
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={draftClassDays}
                        onChange={(e) => setDraftClassDays(e.target.value)}
                        placeholder="e.g. Mon, Tue, Wed, Thu"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Class Timing
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={draftClassTiming}
                        onChange={(e) => setDraftClassTiming(e.target.value)}
                        placeholder="e.g. 8:00 PM – 9:30 PM PKT"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  {selectedDraftBatch && (
                    <p className="text-[11px] font-medium text-emerald-700">
                      Saved schedule for {selectedDraftBatch.name}:{' '}
                      {selectedDraftBatch.days || 'Days not set'} · {selectedDraftBatch.timing}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleQuickStatus(selected, 'approved', 'Approved')}
                    className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                  >
                    Approve Admission
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleQuickStatus(selected, 'rejected', 'Rejected')}
                    className="px-3 py-1.5 text-xs font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                  >
                    Reject Admission
                  </button>
                  {selected.status !== 'archived' ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleQuickStatus(selected, 'archived', 'Archived')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg"
                    >
                      Archive
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleQuickStatus(selected, 'pending', 'Restored')}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                    >
                      Restore to Pending
                    </button>
                  )}
                </div>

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
                      <option value="archived">Archived</option>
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
                {canManage && !editMode && (
                  <button
                    type="button"
                    onClick={() => setEditMode(true)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
                  >
                    Edit Details
                  </button>
                )}
                {canAddStudents &&
                  (selected.registrationType || 'course') === 'course' &&
                  selected.status === 'approved' &&
                  !selected.convertedStudentId && (
                    <button
                      type="button"
                      onClick={() => {
                        const target: AdmissionApplication = {
                          ...selected,
                          ...getDraftAssignmentPayload(selected),
                        };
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
                    onClick={() => void handleSaveChanges()}
                    className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                  >
                    {saving ? 'Saving...' : 'Save Changes'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Safe Delete Duplicate Confirmation */}
      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Admission Application"
        subtitle={deleteTarget ? `${deleteTarget.fullName} · ${deleteTarget.cnic}` : ''}
        description={
          <p>
            You are about to permanently delete the admission request for <strong>{deleteTarget?.fullName}</strong> ({deleteTarget?.courseName}).
          </p>
        }
        impactItems={
          deleteTarget?.convertedStudentId
            ? [
                `WARNING: This admission was already converted to student account ${deleteTarget.convertedStudentId}.`,
                'Deleting the admission record will NOT delete the student account, fees, or payments.',
                'Consider archiving this record instead of deleting it.',
              ]
            : [
                'Only use permanent deletion for duplicate or spam applications.',
                'Consider archiving if you may want to keep a record for follow-up.',
              ]
        }
        confirmLabel="Delete Permanently"
        requireText="DELETE"
        confirmDisabled={Boolean(deleteTarget?.convertedStudentId) && !isOwner}
        alternativeLabel={
          deleteTarget && deleteTarget.status !== 'archived' ? 'Archive Instead' : undefined
        }
        onAlternative={
          deleteTarget && deleteTarget.status !== 'archived'
            ? () => {
                const target = deleteTarget;
                setDeleteTarget(null);
                void handleQuickStatus(target, 'archived', 'Archived');
              }
            : undefined
        }
        busy={deleteBusy}
        onConfirm={handleConfirmDelete}
      />

      {/* Full-Size Admission Picture Modal */}
      <Modal
        open={Boolean(fullPhotoApp)}
        onClose={() => setFullPhotoApp(null)}
        title="Student Picture"
        subtitle={fullPhotoApp ? `${fullPhotoApp.fullName} · ${fullPhotoApp.courseName}` : undefined}
        size="md"
      >
        {fullPhotoApp && isValidStudentPhotoUrl(fullPhotoApp.photoUrl) && (
          <div className="space-y-4">
            <SubmissionFileViewer
              fileUrl={fullPhotoApp.photoUrl}
              fileName={`${fullPhotoApp.fullName}.jpg`}
              isImage={true}
              isPdf={false}
              alt={fullPhotoApp.fullName}
              imageClassName="max-h-[70vh] w-auto rounded-lg object-contain mx-auto"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <SubmissionFileActionLink
                fileUrl={fullPhotoApp.photoUrl}
                fileName={`${fullPhotoApp.fullName.replace(/[^a-zA-Z0-9_\-]/g, '_')}.jpg`}
                mode="view"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg"
              />
              <button
                type="button"
                onClick={() => setFullPhotoApp(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
