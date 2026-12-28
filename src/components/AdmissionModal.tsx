import { Camera, Check, CheckCircle2, Copy, ExternalLink, Lock, MessageCircle, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Modal } from './Modal';
import {
  ADMISSIONS_WHATSAPP_NUMBER,
  buildAdmissionWhatsAppMessage,
  buildAdmissionWhatsAppUrl,
  submitAdmissionApplication,
} from '../lib/firestoreService';
import type { Course } from '../lib/types';
import { cleanCnicDigits, formatCnic, formatFileSize, formatPKR } from '../lib/utils';

const MAX_ADMISSION_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png'];
const ALLOWED_PHOTO_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png'];

const EDUCATION_OPTIONS = [
  'Middle',
  'Matric / O-Levels',
  'Intermediate / A-Levels',
  'Diploma / DAE',
  'Bachelor / Graduate',
  'Master / Postgraduate',
  'Other',
];

interface AdmissionModalProps {
  open: boolean;
  course: Course | null;
  allCourses: Course[];
  onClose: () => void;
}

export function AdmissionModal({ open, course, allCourses, onClose }: AdmissionModalProps) {
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [fullName, setFullName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [cnic, setCnic] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [education, setEducation] = useState('');
  const [otherEducation, setOtherEducation] = useState('');
  const [address, setAddress] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [savedResult, setSavedResult] = useState<{
    id: string;
    message: string;
    whatsappUrl: string;
    courseName: string;
  } | null>(null);

  const allowCourseChange = Boolean(course?.allowCourseChange);
  const openCourses = allCourses.filter((c) => c.status === 'active' && c.admissionsOpen !== false);
  const activeCourse =
    allCourses.find((c) => c.id === selectedCourseId) || course || null;

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [photoFile]);

  useEffect(() => {
    if (open && course) {
      setSelectedCourseId(course.id);
      setFullName('');
      setFatherName('');
      setCnic('');
      setWhatsappNumber('');
      setEducation('');
      setOtherEducation('');
      setAddress('');
      setPhotoFile(null);
      setPhotoError('');
      if (photoInputRef.current) {
        photoInputRef.current.value = '';
      }
      setError('');
      setCopied(false);
      setSavedResult(null);
      setSubmitting(false);
    }
  }, [open, course]);

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError('');
    setError('');
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const typeLower = (file.type || '').toLowerCase();
    const validType =
      ALLOWED_PHOTO_EXTENSIONS.includes(ext) &&
      (!typeLower || ALLOWED_PHOTO_MIME_TYPES.includes(typeLower));
    if (!validType) {
      setPhotoError('Only JPG, JPEG, and PNG images are allowed.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_ADMISSION_PHOTO_BYTES) {
      setPhotoError('Image size must be 5 MB or smaller.');
      e.target.value = '';
      return;
    }
    setPhotoFile(file);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!activeCourse) {
      setError('Please select a valid course.');
      return;
    }

    const cleanName = fullName.trim();
    const cleanFather = fatherName.trim();
    const cnicDigits = cleanCnicDigits(cnic);
    const cleanPhone = whatsappNumber.trim();
    const phoneDigits = cleanPhone.replace(/\D/g, '');
    const resolvedEducation =
      education === 'Other' ? otherEducation.trim() : education.trim();

    if (cleanName.length < 2) {
      setError('Please enter the student full name (at least 2 characters).');
      return;
    }
    if (cleanFather.length < 2) {
      setError('Please enter the father name (at least 2 characters).');
      return;
    }
    if (cnicDigits.length !== 13) {
      setError('Please enter a valid 13-digit CNIC / B-Form number (e.g. 35202-1234567-1).');
      return;
    }
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      setError('Please enter a valid WhatsApp number (at least 10 digits, e.g. 03001234567).');
      return;
    }
    if (resolvedEducation.length < 2) {
      setError('Please select or enter your education qualification.');
      return;
    }
    if (!photoFile) {
      setPhotoError('Please upload a student picture (JPG, JPEG, or PNG, max 5 MB).');
      setError('Please upload a student picture before submitting your admission form.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitAdmissionApplication({
        fullName: cleanName,
        fatherName: cleanFather,
        cnic: formatCnic(cnicDigits),
        whatsappNumber: cleanPhone,
        course: activeCourse,
        education: resolvedEducation,
        address: address.trim(),
        photoFile,
      });

      const message = buildAdmissionWhatsAppMessage({
        fullName: result.application.fullName,
        fatherName: result.application.fatherName,
        cnic: result.application.cnic,
        whatsappNumber: result.application.whatsappNumber,
        courseName: result.application.courseName,
        education: result.application.education,
        address: result.application.address,
      });

      const whatsappUrl = buildAdmissionWhatsAppUrl({
        fullName: result.application.fullName,
        fatherName: result.application.fatherName,
        cnic: result.application.cnic,
        whatsappNumber: result.application.whatsappNumber,
        courseName: result.application.courseName,
        education: result.application.education,
        address: result.application.address,
      });

      setSavedResult({
        id: result.id,
        message,
        whatsappUrl,
        courseName: result.application.courseName,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not save your admission request. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyMessage = async () => {
    if (!savedResult) return;
    try {
      await navigator.clipboard.writeText(savedResult.message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={savedResult ? 'Application Saved — Send on WhatsApp' : 'Course Admission Form'}
      subtitle={
        savedResult
          ? `Course: ${savedResult.courseName}`
          : activeCourse
          ? `${activeCourse.code} · ${activeCourse.duration} · ${formatPKR(activeCourse.defaultFee)}/mo`
          : undefined
      }
      size="lg"
    >
      {savedResult ? (
        <div className="space-y-5">
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-900">
              <p className="font-semibold">
                Your admission record has been saved in our system.
              </p>
              <p className="mt-1 text-emerald-800">
                Your message has <strong>not</strong> been sent automatically on WhatsApp. Click the button below to open WhatsApp with your details pre-filled, then press <strong>Send</strong> inside WhatsApp to notify our admissions desk ({ADMISSIONS_WHATSAPP_NUMBER}).
              </p>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                Pre-Filled WhatsApp Message Preview
              </span>
              <button
                type="button"
                onClick={handleCopyMessage}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Message'}
              </button>
            </div>
            <pre className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-[#0B192C] whitespace-pre-wrap leading-relaxed">
              {savedResult.message}
            </pre>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              Close
            </button>
            <a
              href={savedResult.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Open WhatsApp &amp; Send Now
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <p className="text-xs text-slate-600 bg-blue-50 border border-blue-100 rounded-lg p-3">
            Complete the form below to register your admission request. Your application will be saved first, then you will open WhatsApp ({ADMISSIONS_WHATSAPP_NUMBER}) to press Send and confirm with our admissions team.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Student Full Name <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Muhammad Ali"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Father Name <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={fatherName}
                onChange={(e) => setFatherName(e.target.value)}
                placeholder="e.g. Ahmed Khan"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                CNIC / B-Form Number <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={15}
                value={cnic}
                onChange={(e) => setCnic(formatCnic(e.target.value))}
                placeholder="35202-1234567-1"
                className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                WhatsApp Number <span className="text-red-600">*</span>
              </label>
              <input
                type="tel"
                required
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="03001234567"
                className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Selected Course <span className="text-red-600">*</span>
              </label>
              {allowCourseChange && openCourses.length > 1 ? (
                <select
                  required
                  value={selectedCourseId}
                  onChange={(e) => setSelectedCourseId(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                >
                  {openCourses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.duration} · {formatPKR(c.defaultFee)}/mo)
                    </option>
                  ))}
                </select>
              ) : (
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    value={activeCourse ? `${activeCourse.title} (${activeCourse.duration} · ${formatPKR(activeCourse.defaultFee)}/mo)` : ''}
                    className="w-full pl-3.5 pr-9 py-2 text-sm font-medium text-[#0B192C] bg-slate-100 border border-slate-300 rounded-lg cursor-not-allowed"
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Education <span className="text-red-600">*</span>
              </label>
              <select
                required
                value={education}
                onChange={(e) => setEducation(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              >
                <option value="">Select education level...</option>
                {EDUCATION_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {education === 'Other' ? (
              <div>
                <label className="block text-sm font-medium text-[#0B192C] mb-1">
                  Specify Education <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={otherEducation}
                  onChange={(e) => setOtherEducation(e.target.value)}
                  placeholder="Enter your qualification"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>
            ) : (
              <div>
                <label className="block text-sm font-medium text-[#0B192C] mb-1">
                  Address <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="City / area"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>
            )}

            {education === 'Other' && (
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-[#0B192C] mb-1">
                  Address <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="City / area"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                Student Picture <span className="text-red-600">*</span>
              </label>
              <input
                ref={photoInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                onChange={handlePhotoChange}
                className="sr-only"
                id="admission-student-photo-input"
              />
              {photoPreviewUrl && photoFile ? (
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <img
                    src={photoPreviewUrl}
                    alt="Selected student picture preview"
                    className="w-24 h-24 rounded-lg object-cover border border-slate-300 bg-white shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-semibold text-[#0B192C] truncate">{photoFile.name}</p>
                    <p className="text-xs text-slate-500">
                      {formatFileSize(photoFile.size)} · Ready to upload with your admission
                    </p>
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="mt-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Change Picture
                    </button>
                  </div>
                </div>
              ) : (
                <label
                  htmlFor="admission-student-photo-input"
                  className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-3 p-4 border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] bg-slate-50/70 hover:bg-blue-50/40 rounded-xl cursor-pointer transition-colors"
                >
                  <div className="w-11 h-11 rounded-full bg-blue-100 text-[#1D4ED8] flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div className="text-center sm:text-left">
                    <p className="text-sm font-semibold text-[#0B192C]">
                      Upload Student Picture
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      JPG, JPEG, or PNG · Maximum size 5 MB
                    </p>
                  </div>
                </label>
              )}
              {photoError && (
                <p className="mt-1.5 text-xs font-medium text-red-700">{photoError}</p>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              {submitting ? 'Saving Application...' : 'Send Now on WhatsApp'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
