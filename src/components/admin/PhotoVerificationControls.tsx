import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  MessageCircle,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { SubmissionFileThumb } from '../SubmissionFileLink';
import {
  reviewAdmissionPhoto,
  reviewDemoRegistrationPhoto,
} from '../../lib/firestoreService';
import {
  formatPhotoFlagCodes,
  getPhotoStatusMeta,
} from '../../lib/photoVerification';
import { logStaffActivity, type AuditActor } from '../../lib/staffService';
import type { PhotoVerificationStatus, RegistrationType } from '../../lib/types';
import { isValidStudentPhotoUrl } from '../../lib/utils';

export interface PhotoVerifiableRecord {
  id: string;
  registrationType?: RegistrationType;
  fullName: string;
  courseName: string;
  whatsappNumber: string;
  photoUrl?: string;
  photoStatus?: PhotoVerificationStatus;
  photoFlags?: string;
  photoQualitySummary?: string;
  photoVerificationNote?: string;
  photoReuploadRequested?: boolean;
  photoReviewedBy?: string;
  photoReviewedAt?: unknown;
}

function toWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  return digits;
}

interface PhotoVerificationControlsProps<T extends PhotoVerifiableRecord> {
  application: T;
  targetCollection?: 'admissions' | 'demoRegistrations';
  canManage: boolean;
  actor: AuditActor | null;
  onViewFullSize: (app: T) => void;
  onUpdated: (patch: Partial<PhotoVerifiableRecord>) => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function PhotoVerificationControls<T extends PhotoVerifiableRecord>({
  application,
  targetCollection = 'admissions',
  canManage,
  actor,
  onViewFullSize,
  onUpdated,
  onRefresh,
  onToast,
}: PhotoVerificationControlsProps<T>) {
  const [note, setNote] = useState(application.photoVerificationNote || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNote(application.photoVerificationNote || '');
  }, [application.id, application.photoVerificationNote]);

  const hasPhoto = isValidStudentPhotoUrl(application.photoUrl);
  const statusMeta = getPhotoStatusMeta(application.photoStatus);
  const flags = formatPhotoFlagCodes(application.photoFlags);
  const isFlagged = application.photoStatus === 'flagged';
  const isRejectedOrReupload =
    application.photoStatus === 'rejected' ||
    application.photoStatus === 'reupload_requested';
  const isDemo =
    targetCollection === 'demoRegistrations' || application.registrationType === 'demo';
  const recordLabel = isDemo ? 'Demo Class registration' : 'Course Admission application';

  const handleReview = async (
    nextStatus: Extract<PhotoVerificationStatus, 'approved' | 'rejected' | 'reupload_requested'>,
    label: string
  ) => {
    if (!canManage || !actor?.uid) return;
    const trimmedNote = note.trim();
    if (
      (nextStatus === 'rejected' || nextStatus === 'reupload_requested') &&
      trimmedNote.length < 3
    ) {
      onToast(
        'Please enter a short reason or instruction before rejecting or requesting a new photo.'
      );
      return;
    }

    const reviewerName = actor.name || actor.email || actor.uid;
    setBusy(true);
    try {
      if (targetCollection === 'demoRegistrations') {
        await reviewDemoRegistrationPhoto({
          registrationId: application.id,
          photoStatus: nextStatus,
          note: trimmedNote,
          reviewedBy: reviewerName,
        });
      } else {
        await reviewAdmissionPhoto({
          admissionId: application.id,
          photoStatus: nextStatus,
          note: trimmedNote,
          reviewedBy: reviewerName,
        });
      }
      await logStaffActivity(actor, {
        action:
          targetCollection === 'demoRegistrations'
            ? `demo_photo_${nextStatus}`
            : `admission_photo_${nextStatus}`,
        targetType: targetCollection,
        targetId: application.id,
        details: `${label} photograph for ${application.fullName} (${application.courseName})${trimmedNote ? ` — ${trimmedNote}` : ''}.`,
      });
      onUpdated({
        photoStatus: nextStatus,
        photoVerificationNote: trimmedNote,
        photoReuploadRequested: nextStatus === 'reupload_requested',
        photoReviewedBy: reviewerName,
      });
      onToast(`Photo status updated: ${getPhotoStatusMeta(nextStatus).label}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update photo verification status.');
    } finally {
      setBusy(false);
    }
  };

  const reuploadMessage = encodeURIComponent(
    `Assalam-o-Alaikum ${application.fullName},\n\nRegarding your ${recordLabel} for ${application.courseName} at LEARN & EARN HUB, please send a clear, recent, front-facing photograph (no mask, sunglasses, or heavy blur) so an administrator can complete manual photo review.${note.trim() ? `\n\nAdmin Note: ${note.trim()}` : ''}\n\nThank you!`
  );

  return (
    <div
      className={`rounded-xl border p-4 space-y-3 ${
        isFlagged
          ? 'bg-amber-50/70 border-amber-200'
          : isRejectedOrReupload
            ? 'bg-red-50/50 border-red-200'
            : 'bg-slate-50 border-slate-200'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start gap-4">
        {hasPhoto ? (
          <button
            type="button"
            onClick={() => onViewFullSize(application)}
            className="w-24 h-24 rounded-xl overflow-hidden border border-slate-300 bg-white shrink-0 hover:ring-2 hover:ring-[#1D4ED8]/40"
            title="Click to view full-size photograph"
          >
            <SubmissionFileThumb
              fileUrl={application.photoUrl || ''}
              alt={application.fullName}
              className="w-full h-full object-cover"
            />
          </button>
        ) : (
          <div className="w-24 h-24 rounded-xl bg-slate-200 text-slate-600 text-xl font-bold flex items-center justify-center shrink-0">
            {application.fullName.slice(0, 1).toUpperCase()}
          </div>
        )}

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Student Photograph &amp; Manual Verification
            </p>
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${statusMeta.className}`}
            >
              {statusMeta.label}
            </span>
          </div>

          {hasPhoto ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onViewFullSize(application)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-white hover:bg-blue-50 border border-blue-200 rounded-lg"
              >
                <Eye className="w-3.5 h-3.5" />
                View Full Size
              </button>
              <span className="text-[11px] text-slate-500">
                Visual check only — does not confirm real identity.
              </span>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              No photograph attached to this record (submitted before photo upload was enabled).
            </p>
          )}

          {application.photoQualitySummary && (
            <p className="text-xs text-slate-700 bg-white/80 border border-slate-200 rounded-lg px-2.5 py-1.5">
              {application.photoQualitySummary}
            </p>
          )}

          {flags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {flags.map((flagLabel) => (
                <span
                  key={flagLabel}
                  className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  {flagLabel}
                </span>
              ))}
            </div>
          )}

          {application.photoReviewedBy && (
            <p className="text-[11px] text-slate-500">
              Last reviewed by{' '}
              <span className="font-medium text-slate-700">{application.photoReviewedBy}</span>
              {application.photoReviewedAt &&
              typeof application.photoReviewedAt === 'object' &&
              'toDate' in application.photoReviewedAt &&
              typeof (application.photoReviewedAt as { toDate: () => Date }).toDate === 'function'
                ? ` on ${(application.photoReviewedAt as { toDate: () => Date }).toDate().toLocaleDateString('en-PK', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}`
                : ''}
            </p>
          )}
        </div>
      </div>

      {canManage && hasPhoto && (
        <div className="border-t border-slate-200/80 pt-3 space-y-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Photo Review Note (required when rejecting or requesting a new photo)
            </label>
            <input
              type="text"
              maxLength={400}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Please upload a clear front-facing photo without sunglasses..."
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReview('approved', 'Approved')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Approve Photo
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReview('rejected', 'Rejected')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg disabled:opacity-60"
            >
              <XCircle className="w-3.5 h-3.5" />
              Reject Photo
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReview('reupload_requested', 'Requested new photo for')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-orange-800 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg disabled:opacity-60"
            >
              <Camera className="w-3.5 h-3.5" />
              Request New Photo
            </button>
            {isRejectedOrReupload && (
              <a
                href={`https://wa.me/${toWhatsAppDigits(application.whatsappNumber)}?text=${reuploadMessage}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Send WhatsApp Request
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
