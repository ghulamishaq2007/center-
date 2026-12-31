import type { FeeStatus, AttendanceStatus, PaymentStatus } from './types';

export const INSTITUTE_NAME = 'LEARN & EARN HUB';
export const INSTITUTE_MOTTO = 'First Choice For Online Education Anywhere.';
export const SUPER_ADMIN_EMAIL = 'g.ishaq2007@gmail.com';
export const STUDENT_AUTH_DOMAIN = 'students.learnandearnhub.pk';

export const HERO_IMAGE = '/src/assets/images/hero_learn_earn_1798357584166.jpg';
export const CAMPUS_IMAGE = '/src/assets/images/institute_campus_study_1798357585119.jpg';
export const COURSE_IMAGES: Record<string, string> = {
  web: '/src/assets/images/course_web_dev_1798357584826.jpg',
  design: '/src/assets/images/course_graphic_design_1798357585405.jpg',
  marketing: '/src/assets/images/course_digital_marketing_1798357585298.jpg',
};

export function cleanCnicDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 13);
}

export function formatCnic(raw: string): string {
  const digits = cleanCnicDigits(raw);
  if (digits.length <= 5) return digits;
  if (digits.length <= 12) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12, 13)}`;
}

export function maskCnic(cnic: string): string {
  const digits = cleanCnicDigits(cnic);
  if (digits.length !== 13) return cnic;
  return `${digits.slice(0, 5)}-*******-${digits.slice(12)}`;
}

export function cnicToSyntheticEmail(rawCnic: string): string {
  return `${cleanCnicDigits(rawCnic)}@${STUDENT_AUTH_DOMAIN}`;
}

export function normalizeTxKey(txId: string): string {
  return txId
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_\-]/g, '')
    .slice(0, 64);
}

export function formatPKR(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `Rs. ${safe.toLocaleString('en-PK')}`;
}

export function currentMonthKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function currentDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const mIdx = Number(mStr) - 1;
  if (!yStr || mIdx < 0 || mIdx > 11) return monthKey;
  return `${MONTH_NAMES[mIdx]} ${yStr}`;
}

export function buildDueDate(monthKey: string, dueDay: number): string {
  const safeDay = String(Math.max(1, Math.min(28, Math.round(dueDay || 10)))).padStart(2, '0');
  return `${monthKey}-${safeDay}`;
}

export function generateDocId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 64);
}

export function generateStudentId(prefix: string, existingIds: string[]): string {
  const year = new Date().getFullYear();
  const safePrefix = (prefix || 'LEH').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'LEH';
  const base = `${safePrefix}-${year}-`;
  let maxNum = 0;
  for (const id of existingIds) {
    if (id.startsWith(base)) {
      const n = parseInt(id.slice(base.length), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${base}${String(maxNum + 1).padStart(3, '0')}`;
}

export function formatTimestamp(ts: unknown): string {
  if (!ts) return '—';
  if (typeof ts === 'string') {
    const parsed = new Date(ts);
    return Number.isNaN(parsed.getTime()) ? ts : parsed.toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    const d = (ts as { toDate: () => Date }).toDate();
    return d.toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    const d = new Date((ts as { seconds: number }).seconds * 1000);
    return d.toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  return '—';
}

export function formatTimestampDateTime(ts: unknown): string {
  if (!ts) return 'Just now';
  let d: Date | null = null;
  if (typeof ts === 'string') {
    const parsed = new Date(ts);
    d = Number.isNaN(parsed.getTime()) ? null : parsed;
  } else if (
    typeof ts === 'object' &&
    ts !== null &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    d = (ts as { toDate: () => Date }).toDate();
  } else if (
    typeof ts === 'object' &&
    ts !== null &&
    'seconds' in ts &&
    typeof (ts as { seconds: number }).seconds === 'number'
  ) {
    d = new Date((ts as { seconds: number }).seconds * 1000);
  }
  if (!d) return 'Just now';
  return d.toLocaleString('en-PK', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getFeeStatusMeta(status: FeeStatus): { label: string; text: string; bg: string; border: string; hex: string } {
  switch (status) {
    case 'paid':
      return {
        label: 'Fully Paid',
        text: 'text-emerald-800',
        bg: 'bg-emerald-50',
        border: 'border-emerald-200',
        hex: '#15803D',
      };
    case 'under_review':
      return {
        label: 'Payment Under Review',
        text: 'text-blue-800',
        bg: 'bg-blue-50',
        border: 'border-blue-200',
        hex: '#1D4ED8',
      };
    case 'partially_paid':
      return {
        label: 'Partially Paid',
        text: 'text-orange-800',
        bg: 'bg-orange-50',
        border: 'border-orange-200',
        hex: '#EA580C',
      };
    default:
      return {
        label: 'Unpaid',
        text: 'text-red-800',
        bg: 'bg-red-50',
        border: 'border-red-200',
        hex: '#DC2626',
      };
  }
}

export function getPaymentStatusMeta(status: PaymentStatus): { label: string; text: string; bg: string } {
  switch (status) {
    case 'approved':
      return { label: 'Approved', text: 'text-emerald-800', bg: 'bg-emerald-50' };
    case 'rejected':
      return { label: 'Rejected', text: 'text-red-800', bg: 'bg-red-50' };
    default:
      return { label: 'Under Review', text: 'text-blue-800', bg: 'bg-blue-50' };
  }
}

export function getAttendanceStatusMeta(status: AttendanceStatus): { label: string; short: string; text: string; bg: string; hex: string } {
  switch (status) {
    case 'present':
      return { label: 'Present', short: 'P', text: 'text-emerald-800', bg: 'bg-emerald-50', hex: '#15803D' };
    case 'late':
      return { label: 'Late', short: 'L', text: 'text-amber-800', bg: 'bg-amber-50', hex: '#D97706' };
    case 'leave':
      return { label: 'Leave', short: 'LV', text: 'text-blue-800', bg: 'bg-blue-50', hex: '#1D4ED8' };
    default:
      return { label: 'Absent', short: 'A', text: 'text-red-800', bg: 'bg-red-50', hex: '#DC2626' };
  }
}

export function downloadCSV(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (value: string | number): string => {
    const str = String(value ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');

  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function isValidHttpOrUploadUrl(url: string | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith('/api/uploads/') ||
    url.startsWith('/src/assets/images/') ||
    url.startsWith('https://')
  );
}

export const SUBMISSION_FILE_SCHEME = 'firestore-submission://';

export function isSubmissionFileRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(SUBMISSION_FILE_SCHEME));
}

export function getSubmissionFileId(url: string | undefined): string {
  if (!url || !url.startsWith(SUBMISSION_FILE_SCHEME)) return '';
  return url.slice(SUBMISSION_FILE_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export function isValidSubmissionFileUrl(url: string | undefined): boolean {
  return isValidHttpOrUploadUrl(url) || isSubmissionFileRef(url);
}

export const PAYMENT_FILE_SCHEME = 'firestore-payment://';

export function isPaymentFileRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(PAYMENT_FILE_SCHEME));
}

export function getPaymentFileId(url: string | undefined): string {
  if (!url || !url.startsWith(PAYMENT_FILE_SCHEME)) return '';
  return url.slice(PAYMENT_FILE_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export function isValidPaymentFileUrl(url: string | undefined): boolean {
  return isValidHttpOrUploadUrl(url) || isPaymentFileRef(url);
}

export const ADMISSION_PHOTO_SCHEME = 'firestore-admission-photo://';

export function isAdmissionPhotoRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(ADMISSION_PHOTO_SCHEME));
}

export function getAdmissionPhotoId(url: string | undefined): string {
  if (!url || !url.startsWith(ADMISSION_PHOTO_SCHEME)) return '';
  return url.slice(ADMISSION_PHOTO_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export const DEMO_REG_PHOTO_SCHEME = 'firestore-demo-reg-photo://';

export function isDemoRegPhotoRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(DEMO_REG_PHOTO_SCHEME));
}

export function getDemoRegPhotoId(url: string | undefined): string {
  if (!url || !url.startsWith(DEMO_REG_PHOTO_SCHEME)) return '';
  return url.slice(DEMO_REG_PHOTO_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export const STUDENT_PHOTO_SCHEME = 'firestore-student-photo://';

export function isStudentPhotoRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(STUDENT_PHOTO_SCHEME));
}

export function getStudentPhotoId(url: string | undefined): string {
  if (!url || !url.startsWith(STUDENT_PHOTO_SCHEME)) return '';
  return url.slice(STUDENT_PHOTO_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export function isValidStudentPhotoUrl(url: string | undefined): url is string {
  return (
    isValidHttpOrUploadUrl(url) ||
    isAdmissionPhotoRef(url) ||
    isDemoRegPhotoRef(url) ||
    isStudentPhotoRef(url)
  );
}

export const DEMO_IMAGE_SCHEME = 'firestore-demo-image://';

export function isDemoImageRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(DEMO_IMAGE_SCHEME));
}

export function getDemoImageId(url: string | undefined): string {
  if (!url || !url.startsWith(DEMO_IMAGE_SCHEME)) return '';
  return url.slice(DEMO_IMAGE_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export function isValidDemoImageUrl(url: string | undefined): url is string {
  return isValidHttpOrUploadUrl(url) || isDemoImageRef(url);
}

export const COURSE_IMAGE_SCHEME = 'firestore-course-image://';

export function isCourseImageRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(COURSE_IMAGE_SCHEME));
}

export function getCourseImageId(url: string | undefined): string {
  if (!url || !url.startsWith(COURSE_IMAGE_SCHEME)) return '';
  return url.slice(COURSE_IMAGE_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export function isValidCourseImageUrl(url: string | undefined): url is string {
  return isValidHttpOrUploadUrl(url) || isCourseImageRef(url);
}

export const ASSIGNMENT_FILE_SCHEME = 'firestore-assignment-file://';

export function isAssignmentFileRef(url: string | undefined): boolean {
  return Boolean(url && url.startsWith(ASSIGNMENT_FILE_SCHEME));
}

export function getAssignmentFileId(url: string | undefined): string {
  if (!url || !url.startsWith(ASSIGNMENT_FILE_SCHEME)) return '';
  return url.slice(ASSIGNMENT_FILE_SCHEME.length).replace(/[^a-zA-Z0-9_\-]/g, '');
}

export function isValidAssignmentFileUrl(url: string | undefined): url is string {
  return isValidHttpOrUploadUrl(url) || isAssignmentFileRef(url);
}

export function formatDemoDate(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '—';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-PK', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDemoTime(timeStr: string): string {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr)) return timeStr || '—';
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return timeStr;
  }
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatDemoTimeRange(startTime: string, endTime: string): string {
  if (!startTime && !endTime) return '—';
  if (!endTime) return formatDemoTime(startTime);
  if (!startTime) return formatDemoTime(endTime);
  return `${formatDemoTime(startTime)} – ${formatDemoTime(endTime)}`;
}

export function getSubmissionStatusMeta(status: string): {
  label: string;
  bg: string;
  text: string;
  border: string;
} {
  switch (status) {
    case 'graded':
      return {
        label: 'Approved / Graded',
        bg: 'bg-emerald-50',
        text: 'text-emerald-800',
        border: 'border-emerald-200',
      };
    case 'needs_correction':
    case 'resubmit':
      return {
        label: 'Correction Requested',
        bg: 'bg-amber-50',
        text: 'text-amber-800',
        border: 'border-amber-200',
      };
    case 'under_review':
      return {
        label: 'Under Review',
        bg: 'bg-blue-50',
        text: 'text-blue-800',
        border: 'border-blue-200',
      };
    default:
      return {
        label: 'Submitted',
        bg: 'bg-blue-50',
        text: 'text-blue-800',
        border: 'border-blue-200',
      };
  }
}

function extractDecodedPath(url?: string): string {
  if (!url) return '';
  const withoutQuery = url.split('?')[0].split('#')[0];
  try {
    return decodeURIComponent(withoutQuery).toLowerCase();
  } catch {
    return withoutQuery.toLowerCase();
  }
}

export function isImageFile(url?: string, fileType?: string, fileName?: string): boolean {
  if (fileType && fileType.toLowerCase().startsWith('image/')) return true;
  if (fileType && fileType.toLowerCase() === 'image') return true;
  const path = extractDecodedPath(url);
  const name = (fileName || '').toLowerCase();
  const extMatch = (s: string) =>
    s.endsWith('.jpg') || s.endsWith('.jpeg') || s.endsWith('.png') || s.endsWith('.webp');
  return extMatch(path) || extMatch(name);
}

export function isPdfFile(url?: string, fileType?: string, fileName?: string): boolean {
  if (fileType && fileType.toLowerCase().includes('pdf')) return true;
  const path = extractDecodedPath(url);
  const name = (fileName || '').toLowerCase();
  return path.endsWith('.pdf') || name.endsWith('.pdf');
}

export function buildUploadDownloadUrl(url: string, fileName?: string): string {
  if (!url.startsWith('/api/uploads/')) return url;
  const sep = url.includes('?') ? '&' : '?';
  const cleanName = (fileName || 'submission').replace(/[^a-zA-Z0-9._\- ]/g, '_').slice(0, 120);
  return `${url}${sep}download=1&name=${encodeURIComponent(cleanName)}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

