import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  Pencil,
  Phone,
  Plus,
  Trash2,
  Users,
  Video,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  deleteDemoClassDoc,
  deleteDemoRegistrationDoc,
  saveDemoClassDoc,
  setDemoClassStatus,
  subscribeAdminDemoClasses,
  subscribeDemoRegistrations,
} from '../../lib/firestoreService';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type { DemoClass, DemoClassStatus, DemoRegistration } from '../../lib/types';
import {
  COURSE_IMAGES,
  currentDateKey,
  formatDemoDate,
  formatDemoTimeRange,
  formatTimestampDateTime,
  isValidDemoImageUrl,
} from '../../lib/utils';
import { Modal } from '../Modal';
import { SubmissionFileThumb } from '../SubmissionFileLink';
import { ConfirmActionModal } from './ConfirmActionModal';

interface DemoClassesSectionProps {
  auditActor: AuditActor | null;
  showToast: (msg: string) => void;
}

const DEFAULT_FORM = {
  courseName: '',
  description: '',
  imageUrl: COURSE_IMAGES.design,
  demoDate: currentDateKey(),
  startTime: '20:00',
  endTime: '21:00',
  status: 'published' as DemoClassStatus,
};

export function DemoClassesSection({ auditActor, showToast }: DemoClassesSectionProps) {
  const [demoClasses, setDemoClasses] = useState<DemoClass[]>([]);
  const [registrations, setRegistrations] = useState<DemoRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | DemoClassStatus>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDemo, setEditingDemo] = useState<DemoClass | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Status & delete state
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DemoClass | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteRegTarget, setDeleteRegTarget] = useState<DemoRegistration | null>(null);
  const [deleteRegBusy, setDeleteRegBusy] = useState(false);

  useEffect(() => {
    const unsubDemos = subscribeAdminDemoClasses(
      (list) => {
        setDemoClasses(list);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load demo classes:', err);
        setLoading(false);
        showToast('Unable to load demo classes. Check permissions.');
      }
    );
    const unsubRegs = subscribeDemoRegistrations(
      (list) => setRegistrations(list),
      (err) => {
        console.error('Failed to load demo registrations:', err);
      }
    );
    return () => {
      unsubDemos();
      unsubRegs();
    };
  }, [showToast]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const registrationsByDemo = useMemo(() => {
    const map = new Map<string, DemoRegistration[]>();
    for (const reg of registrations) {
      const arr = map.get(reg.demoClassId) || [];
      arr.push(reg);
      map.set(reg.demoClassId, arr);
    }
    return map;
  }, [registrations]);

  const filteredDemoClasses = useMemo(() => {
    if (statusFilter === 'all') return demoClasses;
    return demoClasses.filter((d) => d.status === statusFilter);
  }, [demoClasses, statusFilter]);

  const publishedCount = demoClasses.filter((d) => d.status === 'published').length;
  const unpublishedCount = demoClasses.filter((d) => d.status === 'unpublished').length;

  const resetPreview = () => {
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl(null);
    setImageFile(null);
  };

  const openAddModal = () => {
    setEditingDemo(null);
    resetPreview();
    setFormError('');
    setForm({
      ...DEFAULT_FORM,
      demoDate: currentDateKey(),
    });
    setModalOpen(true);
  };

  const openEditModal = (demo: DemoClass) => {
    setEditingDemo(demo);
    resetPreview();
    setFormError('');
    setForm({
      courseName: demo.courseName,
      description: demo.description,
      imageUrl: demo.imageUrl || COURSE_IMAGES.design,
      demoDate: demo.demoDate,
      startTime: demo.startTime,
      endTime: demo.endTime,
      status: demo.status,
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingDemo(null);
    resetPreview();
    setFormError('');
  };

  const handleImageFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setFormError('');
    if (!file) return;
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const mime = (file.type || '').toLowerCase();
    const validType =
      ['jpg', 'jpeg', 'png'].includes(ext) ||
      ['image/jpeg', 'image/jpg', 'image/png'].includes(mime);
    if (!validType) {
      setFormError('Only JPG, JPEG, and PNG images are allowed.');
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Course Image must be 5 MB or smaller.');
      e.target.value = '';
      return;
    }
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(file);
    setImagePreviewUrl(URL.createObjectURL(file));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const savedId = await saveDemoClassDoc({
        editingId: editingDemo?.id,
        courseName: form.courseName,
        description: form.description,
        demoDate: form.demoDate,
        startTime: form.startTime,
        endTime: form.endTime,
        status: form.status,
        imageUrl: form.imageUrl,
        imageFile,
      });

      await logStaffActivity(auditActor, {
        action: editingDemo ? 'demo_class_updated' : 'demo_class_created',
        targetType: 'demoClasses',
        targetId: savedId,
        details: `${editingDemo ? 'Updated' : 'Created'} free demo class "${form.courseName.trim()}" (${form.status}).`,
      });

      showToast(
        editingDemo
          ? 'Demo class updated. Frontend refreshed automatically.'
          : form.status === 'published'
          ? 'Free demo class added and published.'
          : 'Free demo class saved as unpublished.'
      );
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save demo class.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (demo: DemoClass) => {
    const nextStatus: DemoClassStatus = demo.status === 'published' ? 'unpublished' : 'published';
    setBusyId(demo.id);
    try {
      await setDemoClassStatus(demo.id, nextStatus);
      await logStaffActivity(auditActor, {
        action: nextStatus === 'published' ? 'demo_class_published' : 'demo_class_unpublished',
        targetType: 'demoClasses',
        targetId: demo.id,
        details: `${nextStatus === 'published' ? 'Published' : 'Unpublished'} demo class "${demo.courseName}".`,
      });
      showToast(
        nextStatus === 'published'
          ? `"${demo.courseName}" published to Demo Classes page.`
          : `"${demo.courseName}" unpublished and hidden from visitors.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update demo class status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const linkedRegs = (registrationsByDemo.get(deleteTarget.id) || []).map((r) => r.id);
      await deleteDemoClassDoc(deleteTarget.id, linkedRegs);
      await logStaffActivity(auditActor, {
        action: 'demo_class_deleted',
        targetType: 'demoClasses',
        targetId: deleteTarget.id,
        details: `Deleted demo class "${deleteTarget.courseName}" and ${linkedRegs.length} linked registration(s).`,
      });
      if (expandedId === deleteTarget.id) setExpandedId(null);
      showToast(`Demo class "${deleteTarget.courseName}" deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete demo class.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleConfirmDeleteReg = async () => {
    if (!deleteRegTarget) return;
    setDeleteRegBusy(true);
    try {
      await deleteDemoRegistrationDoc(deleteRegTarget.id);
      await logStaffActivity(auditActor, {
        action: 'demo_registration_deleted',
        targetType: 'demoRegistrations',
        targetId: deleteRegTarget.id,
        details: `Removed demo registration for "${deleteRegTarget.studentName}" (${deleteRegTarget.courseName}).`,
      });
      showToast(`Registration for ${deleteRegTarget.studentName} removed.`);
      setDeleteRegTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove registration.');
    } finally {
      setDeleteRegBusy(false);
    }
  };

  return (
    <div className="space-y-4 animate-fade-up">
      {/* Toolbar matching Courses section */}
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
          {(['all', 'published', 'unpublished'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-md capitalize transition-colors ${
                statusFilter === tab
                  ? 'bg-[#0B192C] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab === 'all'
                ? `All (${demoClasses.length})`
                : tab === 'published'
                ? `Published (${publishedCount})`
                : `Unpublished (${unpublishedCount})`}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
        >
          <Plus className="w-4 h-4" />
          Add Demo Class
        </button>
      </div>

      {/* Content */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-72 bg-slate-100 border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : filteredDemoClasses.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <Video className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="mt-2 text-sm text-slate-500">
            {statusFilter === 'unpublished'
              ? 'No unpublished demo classes.'
              : statusFilter === 'published'
              ? 'No published demo classes yet. Add a demo class and set it to Published to show it on the website.'
              : 'No demo classes added yet. Click "Add Demo Class" to schedule your first free demo session.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredDemoClasses.map((demo) => {
              const isPublished = demo.status === 'published';
              const regs = registrationsByDemo.get(demo.id) || [];
              const imgSrc = isValidDemoImageUrl(demo.imageUrl) ? demo.imageUrl : COURSE_IMAGES.design;
              const isExpanded = expandedId === demo.id;

              return (
                <div
                  key={demo.id}
                  className={`bg-white border rounded-xl overflow-hidden flex flex-col ${
                    isPublished ? 'border-slate-200' : 'border-slate-300 opacity-95'
                  }`}
                >
                  <div className="relative h-36 bg-slate-100">
                    <SubmissionFileThumb
                      fileUrl={imgSrc}
                      alt={demo.courseName}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-2.5 left-2.5">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded border bg-emerald-50 text-emerald-800 border-emerald-200">
                        Free Demo
                      </span>
                    </div>
                    <div className="absolute top-2.5 right-2.5">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                          isPublished
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-900/85 text-white border-slate-700'
                        }`}
                      >
                        {isPublished ? 'Published' : 'Unpublished'}
                      </span>
                    </div>
                  </div>

                  <div className="p-5 flex flex-col flex-1">
                    <h3 className="font-display text-base font-bold text-[#0B192C]">
                      {demo.courseName}
                    </h3>
                    <p className="mt-1.5 text-sm text-slate-600 line-clamp-3 flex-1">
                      {demo.description}
                    </p>

                    <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                        <span className="font-medium text-[#0B192C]">
                          {formatDemoDate(demo.demoDate)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                        <span>{formatDemoTimeRange(demo.startTime, demo.endTime)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : demo.id)}
                      className="mt-3 w-full inline-flex items-center justify-between px-3 py-2 text-xs font-semibold text-[#0B192C] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#1D4ED8]" />
                        Registered Students ({regs.length})
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </button>

                    <div className="mt-3 flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === demo.id}
                        onClick={() => void handleToggleStatus(demo)}
                        className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-60 ${
                          isPublished
                            ? 'text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-200'
                            : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                        }`}
                      >
                        {isPublished ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            Unpublish
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            Publish
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(demo)}
                        className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-slate-50 rounded-lg"
                        title="Edit demo class"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(demo)}
                        className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                        title="Delete demo class"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Registered Students Panel displayed under the selected demo class */}
          {expandedId && (() => {
            const demo = demoClasses.find((d) => d.id === expandedId);
            if (!demo) return null;
            const regs = registrationsByDemo.get(demo.id) || [];
            return (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden animate-fade-up">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#0B192C]">
                      Registered Students — {demo.courseName}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {formatDemoDate(demo.demoDate)} · {formatDemoTimeRange(demo.startTime, demo.endTime)} · {regs.length} student(s)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedId(null)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                  >
                    Close
                  </button>
                </div>

                {regs.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500 text-center">
                    No students have registered for this demo class yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50/70 text-left text-xs text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-3 font-medium">Student Name</th>
                          <th className="px-4 py-3 font-medium">WhatsApp Number</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                          <th className="px-4 py-3 font-medium">Registered At</th>
                          <th className="px-4 py-3 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {regs.map((reg) => (
                          <tr key={reg.id}>
                            <td className="px-4 py-3 font-semibold text-[#0B192C]">
                              {reg.fullName || reg.studentName}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-700">
                              <span className="inline-flex items-center gap-1.5">
                                <Phone className="w-3.5 h-3.5 text-emerald-600" />
                                {reg.whatsappNumber}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span className="text-[11px] font-semibold capitalize px-2 py-0.5 rounded border bg-slate-50 text-slate-700 border-slate-200">
                                {reg.status || 'pending'}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">
                              {formatTimestampDateTime(reg.createdAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setDeleteRegTarget(reg)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Add / Edit Demo Class Modal */}
      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editingDemo ? 'Edit Demo Class' : 'Add Demo Class'}
        subtitle="All demo classes are FREE — no payment or fee is collected."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Course Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.courseName}
                onChange={(e) => setForm({ ...form, courseName: e.target.value })}
                placeholder="e.g. Graphic Design Free Demo Class"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Demo Date *
              </label>
              <input
                type="date"
                required
                value={form.demoDate}
                onChange={(e) => setForm({ ...form, demoDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Demo Class Status *
              </label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as DemoClassStatus })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="published">Published (Visible to Visitors)</option>
                <option value="unpublished">Unpublished (Admin Only)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Demo Start Time *
              </label>
              <input
                type="time"
                required
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Demo End Time *
              </label>
              <input
                type="time"
                required
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Course Description *
            </label>
            <textarea
              rows={3}
              required
              maxLength={800}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Write a short description of what students will learn in this free demo class..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="space-y-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <label className="block text-xs font-medium text-slate-700">
              Course Image (JPG, JPEG, PNG — max 5 MB)
            </label>

            {(imagePreviewUrl || isValidDemoImageUrl(form.imageUrl)) && (
              <div className="w-full max-w-xs h-32 rounded-lg overflow-hidden border border-slate-200 bg-white">
                {imagePreviewUrl ? (
                  <img
                    src={imagePreviewUrl}
                    alt="Demo class preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <SubmissionFileThumb
                    fileUrl={form.imageUrl}
                    alt="Demo class preview"
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
            )}

            <input
              type="text"
              value={imageFile ? '' : form.imageUrl}
              disabled={Boolean(imageFile)}
              onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
              placeholder="https://... or upload an image below"
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
            />

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                onChange={handleImageFileChange}
                className="flex-1 min-w-[200px] text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-[#1D4ED8]"
              />
              {imageFile && (
                <button
                  type="button"
                  onClick={resetPreview}
                  className="text-xs font-medium px-2.5 py-1.5 text-red-700 bg-red-50 border border-red-200 rounded-lg"
                >
                  Remove Upload
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {[
                { label: 'Web Dev', url: COURSE_IMAGES.web },
                { label: 'Design', url: COURSE_IMAGES.design },
                { label: 'Marketing', url: COURSE_IMAGES.marketing },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    resetPreview();
                    setForm({ ...form, imageUrl: preset.url });
                  }}
                  className="text-[11px] font-medium px-2.5 py-1 bg-white border border-slate-200 hover:border-[#1D4ED8] rounded text-slate-700"
                >
                  Use {preset.label} Cover
                </button>
              ))}
            </div>
          </div>

          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-800">
            Free Demo Class: Visitors register using the complete student registration form (including CNIC, WhatsApp, Emergency Contact, Education, and Student Photograph) with no fee or payment option. Review all submissions under Demo Registrations.
          </div>

          {formError && (
            <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
            >
              {saving ? 'Saving...' : editingDemo ? 'Save Changes' : 'Save Demo Class'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Demo Class Confirmation */}
      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title="Delete Demo Class"
        description={
          deleteTarget
            ? `Are you sure you want to permanently delete "${deleteTarget.courseName}"? It will be removed from the website along with ${(registrationsByDemo.get(deleteTarget.id) || []).length} registered student record(s).`
            : ''
        }
        confirmLabel="Delete"
        tone="danger"
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {/* Delete Registration Confirmation */}
      <ConfirmActionModal
        open={Boolean(deleteRegTarget)}
        title="Remove Demo Registration"
        description={
          deleteRegTarget
            ? `Are you sure you want to delete the registration for "${deleteRegTarget.studentName}"?`
            : ''
        }
        confirmLabel="Delete"
        tone="danger"
        busy={deleteRegBusy}
        onClose={() => setDeleteRegTarget(null)}
        onConfirm={() => void handleConfirmDeleteReg()}
      />
    </div>
  );
}
