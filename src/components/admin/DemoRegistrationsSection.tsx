import {
  Archive,
  Calendar,
  Clock,
  Eye,
  Info,
  MessageCircle,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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
  deleteDemoRegistrationDoc,
  subscribeAdminDemoClasses,
  subscribeDemoRegistrations,
  updateAdmissionDetails,
  updateAdmissionStatus,
  updateDemoRegistrationDetails,
  updateDemoRegistrationStatus,
} from '../../lib/firestoreService';
import { getPhotoStatusMeta } from '../../lib/photoVerification';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type {
  AdmissionApplication,
  AdmissionStatus,
  DemoClass,
  DemoRegistration,
  PhotoVerificationStatus,
} from '../../lib/types';
import {
  formatDemoDate,
  formatDemoTimeRange,
  isValidStudentPhotoUrl,
} from '../../lib/utils';
import { formatDobDisplay, resolveDisplayAge } from '../../lib/validation';

type UnifiedDemoRecord = {
  id: string;
  source: 'demoRegistrations' | 'admissions';
  registrationType: 'demo';
  demoClassId: string;
  courseName: string;
  demoDate?: string;
  startTime?: string;
  endTime?: string;
  fullName: string;
  fatherName?: string;
  cnic?: string;
  cnicDigits?: string;
  whatsappNumber: string;
  dateOfBirth?: string;
  age?: number;
  education?: string;
  address?: string;
  emergencyContact?: string;
  photoUrl?: string;
  photoStatus?: PhotoVerificationStatus;
  photoFlags?: string;
  photoQualitySummary?: string;
  photoVerificationNote?: string;
  photoReuploadRequested?: boolean;
  photoReviewedBy?: string;
  photoReviewedAt?: unknown;
  status: AdmissionStatus;
  adminNote?: string;
  createdAt?: unknown;
};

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

function getMillis(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (ts && typeof ts === 'object' && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

function formatCreatedDate(createdAt: unknown): string {
  if (
    createdAt &&
    typeof createdAt === 'object' &&
    'toDate' in createdAt &&
    typeof (createdAt as { toDate: () => Date }).toDate === 'function'
  ) {
    return (createdAt as { toDate: () => Date }).toDate().toLocaleDateString('en-PK', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  return '—';
}

function fromDemoRegDoc(d: DemoRegistration): UnifiedDemoRecord {
  return {
    id: d.id,
    source: 'demoRegistrations',
    registrationType: 'demo',
    demoClassId: d.demoClassId,
    courseName: d.courseName,
    demoDate: d.demoDate,
    startTime: d.startTime,
    endTime: d.endTime,
    fullName: d.fullName || d.studentName,
    fatherName: d.fatherName,
    cnic: d.cnic,
    cnicDigits: d.cnicDigits,
    whatsappNumber: d.whatsappNumber,
    dateOfBirth: d.dateOfBirth,
    age: d.age,
    education: d.education,
    address: d.address,
    emergencyContact: d.emergencyContact,
    photoUrl: d.photoUrl,
    photoStatus: d.photoStatus,
    photoFlags: d.photoFlags,
    photoQualitySummary: d.photoQualitySummary,
    photoVerificationNote: d.photoVerificationNote,
    photoReuploadRequested: d.photoReuploadRequested,
    photoReviewedBy: d.photoReviewedBy,
    photoReviewedAt: d.photoReviewedAt,
    status: d.status || 'pending',
    adminNote: d.adminNote,
    createdAt: d.createdAt,
  };
}

function fromLegacyAdmissionDoc(a: AdmissionApplication): UnifiedDemoRecord {
  return {
    id: a.id,
    source: 'admissions',
    registrationType: 'demo',
    demoClassId: a.courseId,
    courseName: a.courseName,
    fullName: a.fullName,
    fatherName: a.fatherName,
    cnic: a.cnic,
    cnicDigits: a.cnicDigits,
    whatsappNumber: a.whatsappNumber,
    dateOfBirth: a.dateOfBirth,
    age: a.age,
    education: a.education,
    address: a.address,
    emergencyContact: a.emergencyContact,
    photoUrl: a.photoUrl,
    photoStatus: a.photoStatus,
    photoFlags: a.photoFlags,
    photoQualitySummary: a.photoQualitySummary,
    photoVerificationNote: a.photoVerificationNote,
    photoReuploadRequested: a.photoReuploadRequested,
    photoReviewedBy: a.photoReviewedBy,
    photoReviewedAt: a.photoReviewedAt,
    status: a.status,
    adminNote: a.adminNote,
    createdAt: a.createdAt,
  };
}

interface DemoRegistrationsSectionProps {
  legacyDemoAdmissions?: AdmissionApplication[];
  canManage: boolean;
  canDelete: boolean;
  isOwner: boolean;
  actor: AuditActor | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function DemoRegistrationsSection({
  legacyDemoAdmissions = [],
  canManage,
  canDelete,
  isOwner,
  actor,
  onRefresh,
  onToast,
}: DemoRegistrationsSectionProps) {
  const [liveRegs, setLiveRegs] = useState<DemoRegistration[]>([]);
  const [demoClasses, setDemoClasses] = useState<DemoClass[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [demoFilter, setDemoFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL' | AdmissionStatus>('ACTIVE');
  const [photoFilter, setPhotoFilter] = useState<'ALL' | PhotoVerificationStatus>('ALL');

  const [selected, setSelected] = useState<UnifiedDemoRecord | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftFather, setDraftFather] = useState('');
  const [draftPhone, setDraftPhone] = useState('');
  const [draftEmergency, setDraftEmergency] = useState('');
  const [draftEducation, setDraftEducation] = useState('');
  const [draftAddress, setDraftAddress] = useState('');
  const [draftStatus, setDraftStatus] = useState<AdmissionStatus>('pending');
  const [draftNote, setDraftNote] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<UnifiedDemoRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [fullPhotoApp, setFullPhotoApp] = useState<UnifiedDemoRecord | null>(null);

  useEffect(() => {
    const unsubRegs = subscribeDemoRegistrations(
      (list) => {
        setLiveRegs(list);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load demo registrations:', err);
        setLoading(false);
        onToast('Unable to load demo registrations. Check database permissions.');
      }
    );
    const unsubDemos = subscribeAdminDemoClasses(
      (list) => setDemoClasses(list),
      () => {
        // Non-blocking fallback for filter dropdown
      }
    );
    return () => {
      unsubRegs();
      unsubDemos();
    };
  }, [onToast]);

  const demoClassMap = useMemo(() => {
    const map = new Map<string, DemoClass>();
    for (const d of demoClasses) map.set(d.id, d);
    return map;
  }, [demoClasses]);

  const records = useMemo<UnifiedDemoRecord[]>(() => {
    const primary = liveRegs.map((d) => {
      const rec = fromDemoRegDoc(d);
      const cls = demoClassMap.get(d.demoClassId);
      if (cls) {
        if (!rec.demoDate) rec.demoDate = cls.demoDate;
        if (!rec.startTime) rec.startTime = cls.startTime;
        if (!rec.endTime) rec.endTime = cls.endTime;
      }
      return rec;
    });
    const legacy = legacyDemoAdmissions.map(fromLegacyAdmissionDoc);
    return [...primary, ...legacy].sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
  }, [liveRegs, legacyDemoAdmissions, demoClassMap]);

  const filterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of demoClasses) map.set(d.id, d.courseName);
    for (const r of records) {
      if (!map.has(r.demoClassId)) map.set(r.demoClassId, r.courseName);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [demoClasses, records]);

  const counts = useMemo(() => {
    return {
      total: records.filter((a) => a.status !== 'archived').length,
      pending: records.filter((a) => a.status === 'pending').length,
      approved: records.filter((a) => a.status === 'approved').length,
      rejected: records.filter((a) => a.status === 'rejected').length,
      photoNeedsReview: records.filter(
        (a) =>
          a.status !== 'archived' &&
          a.photoUrl &&
          (!a.photoStatus ||
            a.photoStatus === 'flagged' ||
            a.photoStatus === 'pending_review' ||
            a.photoStatus === 'reupload_requested')
      ).length,
    };
  }, [records]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((a) => {
      if (demoFilter !== 'ALL' && a.demoClassId !== demoFilter) return false;
      if (statusFilter === 'ACTIVE' && a.status === 'archived') return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'ACTIVE' && a.status !== statusFilter) {
        return false;
      }
      if (photoFilter !== 'ALL') {
        const effPhoto = a.photoStatus || 'pending_review';
        if (effPhoto !== photoFilter) return false;
      }
      if (!q) return true;
      return (
        a.fullName.toLowerCase().includes(q) ||
        (a.fatherName || '').toLowerCase().includes(q) ||
        (a.cnic || '').includes(q) ||
        (a.cnicDigits || '').includes(q) ||
        a.whatsappNumber.includes(q) ||
        (a.emergencyContact || '').includes(q) ||
        a.courseName.toLowerCase().includes(q)
      );
    });
  }, [records, search, demoFilter, statusFilter, photoFilter]);

  const openDetails = (app: UnifiedDemoRecord, startEdit = false) => {
    setSelected(app);
    setEditMode(startEdit);
    setDraftName(app.fullName);
    setDraftFather(app.fatherName || '');
    setDraftPhone(app.whatsappNumber);
    setDraftEmergency(app.emergencyContact || '');
    setDraftEducation(app.education || '');
    setDraftAddress(app.address || '');
    setDraftStatus(app.status);
    setDraftNote(app.adminNote || '');
  };

  const handleQuickStatus = async (
    app: UnifiedDemoRecord,
    nextStatus: AdmissionStatus,
    label: string
  ) => {
    if (!canManage) return;
    setSaving(true);
    try {
      if (app.source === 'demoRegistrations') {
        await updateDemoRegistrationStatus({
          registrationId: app.id,
          status: nextStatus,
          adminNote: app.adminNote,
        });
      } else {
        await updateAdmissionStatus({
          admissionId: app.id,
          status: nextStatus,
          adminNote: app.adminNote,
        });
      }
      await logStaffActivity(actor, {
        action: `demo_registration_${nextStatus}`,
        targetType: app.source,
        targetId: app.id,
        details: `${label} demo class registration for ${app.fullName} (${app.courseName}).`,
      });
      if (selected?.id === app.id) {
        setSelected({ ...app, status: nextStatus });
        setDraftStatus(nextStatus);
      }
      onToast(`Demo registration for ${app.fullName} marked as ${STATUS_META[nextStatus].label}.`);
      if (app.source === 'admissions') await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update demo registration status.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveChanges = async () => {
    if (!selected || !canManage) return;
    if (draftName.trim().length < 2) {
      onToast('Student name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      if (selected.source === 'demoRegistrations') {
        await updateDemoRegistrationDetails({
          registrationId: selected.id,
          fullName: draftName,
          fatherName: draftFather,
          whatsappNumber: draftPhone,
          education: draftEducation,
          address: draftAddress,
          emergencyContact: draftEmergency,
          status: draftStatus,
          adminNote: draftNote,
        });
      } else {
        await updateAdmissionDetails({
          admissionId: selected.id,
          fullName: draftName,
          fatherName: draftFather || 'Not Provided',
          whatsappNumber: draftPhone,
          education: draftEducation || 'Not Provided',
          address: draftAddress,
          status: draftStatus,
          adminNote: draftNote,
        });
      }
      await logStaffActivity(actor, {
        action: 'demo_registration_updated',
        targetType: selected.source,
        targetId: selected.id,
        details: `Edited demo registration for ${draftName.trim()} (${selected.courseName}) — status: ${draftStatus}.`,
      });
      setSelected({
        ...selected,
        fullName: draftName.trim(),
        fatherName: draftFather.trim(),
        whatsappNumber: draftPhone.trim(),
        emergencyContact: draftEmergency.trim(),
        education: draftEducation.trim(),
        address: draftAddress.trim(),
        status: draftStatus,
        adminNote: draftNote.trim(),
      });
      setEditMode(false);
      onToast('Demo registration updated.');
      if (selected.source === 'admissions') await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save demo registration changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      if (deleteTarget.source === 'demoRegistrations') {
        await deleteDemoRegistrationDoc(deleteTarget.id);
      } else {
        await deleteAdmissionDoc(deleteTarget.id);
      }
      await logStaffActivity(actor, {
        action: 'demo_registration_deleted',
        targetType: deleteTarget.source,
        targetId: deleteTarget.id,
        details: `Permanently deleted demo registration for ${deleteTarget.fullName} (${deleteTarget.courseName}).`,
      });
      if (selected?.id === deleteTarget.id) setSelected(null);
      setDeleteTarget(null);
      onToast(`Demo registration for ${deleteTarget.fullName} deleted.`);
      if (deleteTarget.source === 'admissions') await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to delete demo registration.');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Info notice: strictly separate from paid admissions */}
      <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-slate-700">
        <Info className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
        <p>
          <strong>Free Demo Class Registrations</strong> are stored and managed completely
          separately from regular paid course admissions. Approving a demo registration does{' '}
          <strong>not</strong> automatically enroll the student as a paid course student or create
          any fee voucher.
        </p>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Active Demo', value: counts.total, color: 'text-[#0B192C]' },
          { label: 'Pending', value: counts.pending, color: 'text-amber-700' },
          { label: 'Approved', value: counts.approved, color: 'text-emerald-700' },
          { label: 'Rejected', value: counts.rejected, color: 'text-red-700' },
          { label: 'Photo Review', value: counts.photoNeedsReview, color: 'text-orange-700' },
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
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, father name, CNIC, WhatsApp, emergency contact, or demo class..."
            className="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 focus:border-[#1D4ED8]"
          />
        </div>
        <select
          value={demoFilter}
          onChange={(e) => setDemoFilter(e.target.value)}
          className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Demo Classes</option>
          {filterOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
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
        {loading ? (
          <p className="p-10 text-sm text-slate-500 text-center">Loading demo registrations...</p>
        ) : filtered.length === 0 ? (
          <p className="p-10 text-sm text-slate-500 text-center">
            {records.length === 0
              ? 'No demo class registrations have been submitted yet.'
              : 'No demo class registrations match your current filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Selected Demo Class</th>
                  <th className="px-4 py-3 font-medium">CNIC / B-Form</th>
                  <th className="px-4 py-3 font-medium">WhatsApp</th>
                  <th className="px-4 py-3 font-medium">Photo Status</th>
                  <th className="px-4 py-3 font-medium">Registered On</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((app) => {
                  const meta = STATUS_META[app.status] || STATUS_META.pending;
                  const photoMeta = getPhotoStatusMeta(app.photoStatus);
                  const canDeleteApp = isOwner || canDelete;
                  return (
                    <tr key={`${app.source}:${app.id}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {isValidStudentPhotoUrl(app.photoUrl) ? (
                            <button
                              type="button"
                              onClick={() => setFullPhotoApp(app)}
                              title="View full-size photograph"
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
                            <p className="text-xs text-slate-500">
                              {app.fatherName ? `S/D of ${app.fatherName}` : 'Quick registration'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-slate-800 font-medium">{app.courseName}</p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="inline-block text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                            Free Demo
                          </span>
                          {app.demoDate && (
                            <span className="text-[11px] text-slate-500">
                              {formatDemoDate(app.demoDate)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">
                        {app.cnic || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">
                        {app.whatsappNumber}
                      </td>
                      <td className="px-4 py-3">
                        {app.photoUrl ? (
                          <span
                            className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${photoMeta.className}`}
                          >
                            {photoMeta.label}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">No photo</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {formatCreatedDate(app.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded border ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetails(app, false)}
                            title="View details & review photo"
                            className="p-1.5 text-slate-600 hover:text-[#0B192C] border border-slate-200 hover:bg-slate-100 rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={`https://wa.me/${toWhatsAppDigits(app.whatsappNumber)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Chat on WhatsApp"
                            className="p-1.5 text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openDetails(app, true)}
                              title="Edit demo registration"
                              className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-blue-50 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManage && app.status !== 'archived' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickStatus(app, 'archived', 'Archived')}
                              title="Archive demo registration"
                              className="p-1.5 text-slate-600 hover:text-amber-700 border border-slate-200 hover:bg-amber-50 rounded-lg"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManage && app.status === 'archived' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickStatus(app, 'pending', 'Restored')}
                              title="Restore demo registration"
                              className="p-1.5 text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-lg"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteApp && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(app)}
                              title="Delete demo registration"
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

      {/* Demo Registration Details / Edit Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={editMode ? 'Edit Demo Class Registration' : 'Demo Class Registration Details'}
        subtitle={selected ? `${selected.fullName} · ${selected.courseName} (Free Demo)` : undefined}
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
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    WhatsApp Number
                  </label>
                  <input
                    type="tel"
                    value={draftPhone}
                    onChange={(e) => setDraftPhone(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Emergency Contact
                  </label>
                  <input
                    type="tel"
                    value={draftEmergency}
                    onChange={(e) => setDraftEmergency(e.target.value)}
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
                <div>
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
                  targetCollection={selected.source}
                  canManage={canManage}
                  actor={actor}
                  onViewFullSize={(app) => setFullPhotoApp(app)}
                  onUpdated={(patch) =>
                    setSelected((prev) =>
                      prev ? { ...prev, ...patch, registrationType: 'demo' } : prev
                    )
                  }
                  onRefresh={selected.source === 'admissions' ? onRefresh : async () => {}}
                  onToast={onToast}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <div>
                    <p className="text-xs text-slate-500">Student Full Name</p>
                    <p className="font-semibold text-[#0B192C]">{selected.fullName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Father Name</p>
                    <p className="font-medium text-[#0B192C]">
                      {selected.fatherName || 'Not provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">CNIC / B-Form Number</p>
                    <p className="font-mono text-[#0B192C]">{selected.cnic || 'Not provided'}</p>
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
                  <div>
                    <p className="text-xs text-slate-500">Emergency Contact</p>
                    <p className="font-mono text-[#0B192C]">
                      {selected.emergencyContact || 'Not provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Education</p>
                    <p className="text-[#0B192C]">{selected.education || 'Not provided'}</p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs text-slate-500">Address</p>
                    <p className="text-[#0B192C]">{selected.address || 'Not provided'}</p>
                  </div>
                  <div className="sm:col-span-2 pt-2 border-t border-slate-200">
                    <p className="text-xs text-slate-500">Selected Demo Class</p>
                    <p className="font-semibold text-[#0B192C]">{selected.courseName}</p>
                    {(selected.demoDate || (selected.startTime && selected.endTime)) && (
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        {selected.demoDate && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5 text-[#1D4ED8]" />
                            {formatDemoDate(selected.demoDate)}
                          </span>
                        )}
                        {selected.startTime && selected.endTime && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-[#1D4ED8]" />
                            {formatDemoTimeRange(selected.startTime, selected.endTime)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Registration Type</p>
                    <p className="font-semibold text-emerald-700">Free Demo Class (Rs. 0)</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Registered On</p>
                    <p className="font-mono text-xs text-[#0B192C]">
                      {formatCreatedDate(selected.createdAt)}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {canManage && (
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleQuickStatus(selected, 'approved', 'Approved')}
                    className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                  >
                    Approve Demo
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void handleQuickStatus(selected, 'contacted', 'Marked contacted')
                    }
                    className="px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                  >
                    Mark Contacted
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleQuickStatus(selected, 'rejected', 'Rejected')}
                    className="px-3 py-1.5 text-xs font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                  >
                    Reject Demo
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
                      Registration Status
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
                    placeholder="Optional demo scheduling or follow-up note..."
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
                Chat on WhatsApp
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

      {/* Safe Delete Confirmation */}
      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Demo Class Registration"
        subtitle={
          deleteTarget
            ? `${deleteTarget.fullName}${deleteTarget.cnic ? ` · ${deleteTarget.cnic}` : ''}`
            : ''
        }
        description={
          <p>
            You are about to permanently delete the demo class registration for{' '}
            <strong>{deleteTarget?.fullName}</strong> ({deleteTarget?.courseName}).
          </p>
        }
        impactItems={[
          'Only use permanent deletion for duplicate or spam demo registrations.',
          'Consider archiving if you may want to keep a record for follow-up.',
        ]}
        confirmLabel="Delete Permanently"
        requireText="DELETE"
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

      {/* Full-Size Photograph Modal */}
      <Modal
        open={Boolean(fullPhotoApp)}
        onClose={() => setFullPhotoApp(null)}
        title="Student Photograph"
        subtitle={
          fullPhotoApp
            ? `${fullPhotoApp.fullName} · ${fullPhotoApp.courseName} (Free Demo)`
            : undefined
        }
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
