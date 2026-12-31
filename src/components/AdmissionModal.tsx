import {
  AlertTriangle,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Modal } from './Modal';
import {
  ADMISSIONS_WHATSAPP_NUMBER,
  AdmissionDuplicateError,
  AdmissionPermissionError,
  buildAdmissionWhatsAppMessage,
  buildAdmissionWhatsAppUrl,
  loadPublicInfo,
  submitAdmissionApplication,
  submitFullDemoRegistration,
} from '../lib/firestoreService';
import {
  analyzeStudentPhoto,
  validateStudentPhotoFile,
  type PhotoVerificationCheckResult,
} from '../lib/photoVerification';
import type { Course, DemoClass, RegistrationType } from '../lib/types';
import {
  cleanCnicDigits,
  currentDateKey,
  formatCnic,
  formatDemoDate,
  formatDemoTimeRange,
  formatFileSize,
  formatPKR,
} from '../lib/utils';
import {
  DEFAULT_MAX_AGE,
  DEFAULT_MIN_AGE,
  getPakistaniPhoneError,
  normalizeAgeBounds,
  validateDobAndAge,
} from '../lib/validation';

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
  course?: Course | null;
  allCourses?: Course[];
  demoClass?: DemoClass | null;
  defaultRegistrationType?: RegistrationType;
  onClose: () => void;
}

export function AdmissionModal({
  open,
  course = null,
  allCourses = [],
  demoClass = null,
  defaultRegistrationType = 'course',
  onClose,
}: AdmissionModalProps) {
  const isDemo = Boolean(demoClass) || defaultRegistrationType === 'demo';
  const registrationType: RegistrationType = isDemo ? 'demo' : 'course';

  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [fullName, setFullName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [cnic, setCnic] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappTouched, setWhatsappTouched] = useState(false);
  const [emergencyContact, setEmergencyContact] = useState('');
  const [emergencyTouched, setEmergencyTouched] = useState(false);
  const [education, setEducation] = useState('');
  const [otherEducation, setOtherEducation] = useState('');
  const [address, setAddress] = useState('');
  const [ageBounds, setAgeBounds] = useState({
    minAge: DEFAULT_MIN_AGE,
    maxAge: DEFAULT_MAX_AGE,
  });

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const [photoChecking, setPhotoChecking] = useState(false);
  const [photoCheck, setPhotoCheck] = useState<PhotoVerificationCheckResult | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Synchronous submission lock prevents duplicate Firestore writes on rapid double-clicks
  const submitLockRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [duplicateInquiryUrl, setDuplicateInquiryUrl] = useState('');
  const [supportHelpUrl, setSupportHelpUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [savedResult, setSavedResult] = useState<{
    id: string;
    registrationType: RegistrationType;
    message: string;
    whatsappUrl: string;
    courseName: string;
    demoDate?: string;
    demoTiming?: string;
  } | null>(null);

  const allowCourseChange = !isDemo && Boolean(course?.allowCourseChange);
  const availableCourses = allCourses.filter(
    (c) => c.status === 'active' && c.admissionsOpen !== false
  );
  const activeCourse =
    allCourses.find((c) => c.id === selectedCourseId) || course || null;
  const todayIso = useMemo(() => currentDateKey(), []);

  // Derived read-only age check — cannot be manually edited by the applicant
  const dobCheck = useMemo(() => {
    if (!dateOfBirth) {
      return { age: null as number | null, error: null as string | null };
    }
    return validateDobAndAge(dateOfBirth, ageBounds.minAge, ageBounds.maxAge);
  }, [dateOfBirth, ageBounds.minAge, ageBounds.maxAge]);

  const inlineWhatsappError = useMemo(() => {
    if (!whatsappTouched && !whatsappNumber) return null;
    return getPakistaniPhoneError('WhatsApp Number', whatsappNumber, true);
  }, [whatsappNumber, whatsappTouched]);

  const inlineEmergencyError = useMemo(() => {
    if (!emergencyTouched && !emergencyContact) return null;
    return getPakistaniPhoneError('Emergency Contact', emergencyContact, isDemo);
  }, [emergencyContact, emergencyTouched, isDemo]);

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
    if (open && (course || demoClass)) {
      let active = true;
      setSelectedCourseId(course?.id || '');
      setFullName('');
      setFatherName('');
      setCnic('');
      setDateOfBirth('');
      setWhatsappNumber('');
      setWhatsappTouched(false);
      setEmergencyContact('');
      setEmergencyTouched(false);
      setEducation('');
      setOtherEducation('');
      setAddress('');
      setPhotoFile(null);
      setPhotoError('');
      setPhotoChecking(false);
      setPhotoCheck(null);
      if (photoInputRef.current) {
        photoInputRef.current.value = '';
      }
      setError('');
      setDuplicateInquiryUrl('');
      setSupportHelpUrl('');
      setCopied(false);
      setSavedResult(null);
      submitLockRef.current = false;
      setSubmitting(false);

      loadPublicInfo()
        .then((info) => {
          if (!active || !info) return;
          setAgeBounds(normalizeAgeBounds(info.minAge, info.maxAge));
        })
        .catch(() => {
          // Keep default eligibility bounds if publicInfo is unreachable
        });

      return () => {
        active = false;
      };
    }
  }, [open, course, demoClass]);

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError('');
    setError('');
    setPhotoCheck(null);

    const validationError = validateStudentPhotoFile(file);
    if (validationError) {
      setPhotoFile(null);
      setPhotoError(validationError);
      e.target.value = '';
      return;
    }

    setPhotoFile(file);
    setPhotoChecking(true);
    try {
      const check = await analyzeStudentPhoto(file);
      setPhotoCheck(check);
      if (!check.passed) {
        setPhotoError(
          check.rejectionReason ||
            'No clear human face was detected. Please upload a clear front-facing student photograph.'
        );
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Automatic face detection could not complete. Please upload another clear front-facing photograph.';
      setPhotoCheck({
        passed: false,
        status: 'rejected',
        rejectionReason: message,
        flags: ['detector_unavailable'],
        flagCodes: 'detector_unavailable',
        summary: `Rejected: ${message} Does not confirm identity.`.slice(0, 400),
        warnings: [message],
        width: 0,
        height: 0,
        blurScore: 0,
        brightnessScore: 0,
        faceCount: -1,
        confidenceScore: 0,
        faceDetectorAvailable: false,
        backendVerified: false,
      });
      setPhotoError(message);
    } finally {
      setPhotoChecking(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) {
      return;
    }
    setError('');
    setDuplicateInquiryUrl('');
    setSupportHelpUrl('');
    setWhatsappTouched(true);
    setEmergencyTouched(true);

    const cleanName = fullName.trim();
    const cleanFather = fatherName.trim();
    const cnicDigits = cleanCnicDigits(cnic);
    const cleanPhone = whatsappNumber.trim();
    const cleanEmergency = emergencyContact.trim();
    const cleanDob = dateOfBirth.trim();
    const resolvedEducation =
      education === 'Other' ? otherEducation.trim() : education.trim();

    // 1. Validate required registration fields
    if (isDemo && !demoClass) {
      setError('Please select a valid demo class.');
      return;
    }
    if (!isDemo && !activeCourse) {
      setError('Please select a valid course.');
      return;
    }
    if (!isDemo && activeCourse && activeCourse.admissionsOpen === false) {
      setError('Admissions for this course are currently closed.');
      return;
    }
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

    // 2. Validate Pakistani mobile numbers strictly (03XXXXXXXXX, exact 11 digits)
    const phoneValidationError = getPakistaniPhoneError('WhatsApp Number', cleanPhone, true);
    if (phoneValidationError) {
      setError(phoneValidationError);
      return;
    }
    const emergencyValidationError = getPakistaniPhoneError(
      'Emergency Contact',
      cleanEmergency,
      isDemo
    );
    if (emergencyValidationError) {
      setError(emergencyValidationError);
      return;
    }

    // 3. Validate Date of Birth and institute min/max age eligibility
    const ageValidation = validateDobAndAge(cleanDob, ageBounds.minAge, ageBounds.maxAge);
    if (ageValidation.error || ageValidation.age === null) {
      setError(ageValidation.error || 'Please select a valid Date of Birth.');
      return;
    }

    if (resolvedEducation.length < 2) {
      setError('Please select or enter your education qualification.');
      return;
    }

    // 4. Verify student photograph has passed human face detection
    if (!photoFile) {
      setPhotoError(
        'Please upload a clear, front-facing student photograph (JPG, JPEG, or PNG, max 5 MB).'
      );
      setError('Please upload a student photograph before submitting your form.');
      return;
    }
    if (photoChecking) {
      setError('Please wait for student photograph verification to complete.');
      return;
    }
    if (!photoCheck || !photoCheck.passed || !photoCheck.backendVerified || photoCheck.status === 'rejected') {
      const reason =
        photoCheck?.rejectionReason ||
        'Your photograph did not pass full-face visibility verification. Please upload a clear front-facing photo showing both eyes, nose, mouth, and chin completely uncovered.';
      setPhotoError(reason);
      setError(reason);
      return;
    }

    // 5. Lock submission and save complete record to Firebase Firestore FIRST
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const checkPayload = {
        passed: photoCheck.passed,
        status: photoCheck.status,
        flagCodes: photoCheck.flagCodes,
        summary: photoCheck.summary,
      };

      if (isDemo && demoClass) {
        const result = await submitFullDemoRegistration({
          demoClass,
          fullName: cleanName,
          fatherName: cleanFather,
          cnic: formatCnic(cnicDigits),
          whatsappNumber: cleanPhone,
          dateOfBirth: cleanDob,
          education: resolvedEducation,
          address: address.trim(),
          emergencyContact: cleanEmergency,
          photoFile,
          photoCheck: checkPayload,
        });

        const formattedDate = formatDemoDate(demoClass.demoDate);
        const formattedTiming = formatDemoTimeRange(demoClass.startTime, demoClass.endTime);

        const waInput = {
          registrationType: 'demo' as const,
          fullName: result.registration.fullName || result.registration.studentName,
          fatherName: result.registration.fatherName || cleanFather,
          cnic: result.registration.cnic || formatCnic(cnicDigits),
          dateOfBirth: result.registration.dateOfBirth || cleanDob,
          age: result.registration.age ?? ageValidation.age,
          whatsappNumber: result.registration.whatsappNumber,
          courseName: result.registration.courseName,
          demoDate: formattedDate,
          demoTiming: formattedTiming,
          education: result.registration.education || resolvedEducation,
          address: result.registration.address,
          emergencyContact: result.registration.emergencyContact || cleanEmergency,
        };

        // 6. ONLY after confirmed Firebase save, transition to confirmation + WhatsApp handoff
        setSavedResult({
          id: result.id,
          registrationType: 'demo',
          message: buildAdmissionWhatsAppMessage(waInput),
          whatsappUrl: buildAdmissionWhatsAppUrl(waInput),
          courseName: result.registration.courseName,
          demoDate: formattedDate,
          demoTiming: formattedTiming,
        });
      } else if (activeCourse) {
        const result = await submitAdmissionApplication({
          registrationType: 'course',
          fullName: cleanName,
          fatherName: cleanFather,
          cnic: formatCnic(cnicDigits),
          whatsappNumber: cleanPhone,
          dateOfBirth: cleanDob,
          course: activeCourse,
          education: resolvedEducation,
          address: address.trim(),
          emergencyContact: cleanEmergency,
          photoFile,
          photoCheck: checkPayload,
        });

        const waInput = {
          registrationType: 'course' as const,
          fullName: result.application.fullName,
          fatherName: result.application.fatherName,
          cnic: result.application.cnic,
          dateOfBirth: result.application.dateOfBirth || cleanDob,
          age: result.application.age ?? ageValidation.age,
          whatsappNumber: result.application.whatsappNumber,
          courseName: result.application.courseName,
          education: result.application.education,
          address: result.application.address,
          emergencyContact: result.application.emergencyContact,
        };

        // 6. ONLY after confirmed Firebase save, transition to confirmation + WhatsApp handoff
        setSavedResult({
          id: result.id,
          registrationType: 'course',
          message: buildAdmissionWhatsAppMessage(waInput),
          whatsappUrl: buildAdmissionWhatsAppUrl(waInput),
          courseName: result.application.courseName,
        });
      }
    } catch (err) {
      // Firebase save failed — DO NOT open WhatsApp or show success confirmation
      if (err instanceof AdmissionDuplicateError) {
        setError(err.message);
        setDuplicateInquiryUrl(err.whatsappUrl);
        setSupportHelpUrl('');
      } else if (err instanceof AdmissionPermissionError) {
        setError(`${err.message} (Your registration was NOT saved and WhatsApp was not opened.)`);
        setDuplicateInquiryUrl('');
        setSupportHelpUrl(err.supportWhatsappUrl);
      } else {
        setDuplicateInquiryUrl('');
        setSupportHelpUrl('');
        setError(
          err instanceof Error
            ? `${err.message} (Your registration was NOT saved and WhatsApp was not opened.)`
            : 'Could not save your registration to the database. Please try again. (WhatsApp was not opened.)'
        );
      }
    } finally {
      submitLockRef.current = false;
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

  const subtitle = savedResult
    ? savedResult.registrationType === 'demo'
      ? `Demo Class: ${savedResult.courseName}`
      : `Course: ${savedResult.courseName}`
    : isDemo && demoClass
    ? `${demoClass.courseName} · Free Demo Class (No Fee)`
    : activeCourse
    ? `${activeCourse.code} · ${activeCourse.duration} · ${formatPKR(activeCourse.defaultFee)}/mo`
    : undefined;

  const isSubmitBlocked =
    submitting ||
    photoChecking ||
    !photoFile ||
    !photoCheck?.passed ||
    !photoCheck?.backendVerified;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        savedResult
          ? savedResult.registrationType === 'demo'
            ? 'Demo Registration Saved — Send on WhatsApp'
            : 'Application Saved — Send on WhatsApp'
          : isDemo
          ? 'Free Demo Class Registration Form'
          : 'Course Admission Form'
      }
      subtitle={subtitle}
      size="lg"
    >
      {savedResult ? (
        <div className="space-y-5">
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-900">
              <p className="font-semibold">
                {savedResult.registrationType === 'demo'
                  ? 'Your free demo class registration has been saved.'
                  : 'Your admission record has been saved in our system.'}
              </p>
              {savedResult.registrationType === 'demo' &&
                (savedResult.demoDate || savedResult.demoTiming) && (
                  <p className="mt-1 text-xs font-medium text-emerald-800">
                    {savedResult.demoDate}
                    {savedResult.demoDate && savedResult.demoTiming ? ' · ' : ''}
                    {savedResult.demoTiming}
                  </p>
                )}
              <p className="mt-1 text-emerald-800">
                Your record is confirmed in Firebase (Request ID:{' '}
                <span className="font-mono font-semibold">{savedResult.id}</span>). Now click the
                button below to open WhatsApp with your complete details pre-filled, then press{' '}
                <strong>Send</strong> inside WhatsApp to notify our team (
                {ADMISSIONS_WHATSAPP_NUMBER}). If your browser blocks opening a new tab, use{' '}
                <strong>Copy Message</strong> below.
              </p>
              {savedResult.registrationType === 'demo' && (
                <p className="mt-1.5 text-xs text-emerald-800">
                  Note: Demo registration is 100% free and does not enroll you as a paid course
                  student. Your uploaded photograph will be manually reviewed by an administrator.
                </p>
              )}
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
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {isDemo && demoClass ? (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-xs text-emerald-900">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                  Selected Demo Class
                </p>
                <p className="text-sm font-bold text-[#0B192C]">{demoClass.courseName}</p>
                <div className="flex flex-wrap items-center gap-3 text-slate-700 pt-0.5">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                    {formatDemoDate(demoClass.demoDate)}
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Clock className="w-3.5 h-3.5 text-emerald-700" />
                    {formatDemoTimeRange(demoClass.startTime, demoClass.endTime)}
                  </span>
                </div>
              </div>
              <span className="self-start sm:self-center text-xs font-semibold px-2.5 py-1 rounded border bg-white text-emerald-800 border-emerald-300 shrink-0">
                Free Demo Class
              </span>
            </div>
          ) : (
            <p className="text-xs rounded-lg p-3 border text-slate-600 bg-blue-50 border-blue-100">
              Complete the form below to register your admission request. Your application will be
              saved first, then you will open WhatsApp ({ADMISSIONS_WHATSAPP_NUMBER}) to press Send
              and confirm with our admissions team.
            </p>
          )}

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
                onChange={(e) => {
                  setCnic(formatCnic(e.target.value));
                  if (duplicateInquiryUrl || supportHelpUrl) {
                    setDuplicateInquiryUrl('');
                    setSupportHelpUrl('');
                    setError('');
                  }
                }}
                placeholder="35202-1234567-1"
                className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Date of Birth <span className="text-red-600">*</span>
              </label>
              <input
                type="date"
                required
                max={todayIso}
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className={`w-full px-3.5 py-2 font-mono text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                  dobCheck.error
                    ? 'border-red-400 focus:ring-red-200 focus:border-red-500'
                    : 'border-slate-300 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]'
                }`}
              />
              {dateOfBirth ? (
                dobCheck.error ? (
                  <p className="mt-1 text-xs font-medium text-red-700">{dobCheck.error}</p>
                ) : dobCheck.age !== null ? (
                  <p className="mt-1 text-xs font-medium text-emerald-700">
                    Calculated Age: <span className="font-mono font-bold">{dobCheck.age}</span> years (Eligible: {ageBounds.minAge}–{ageBounds.maxAge} yrs)
                  </p>
                ) : null
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Eligible age: {ageBounds.minAge}–{ageBounds.maxAge} years (age calculated automatically).
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                WhatsApp Number <span className="text-red-600">*</span>
              </label>
              <input
                type="tel"
                inputMode="numeric"
                required
                value={whatsappNumber}
                onChange={(e) => {
                  setWhatsappNumber(e.target.value);
                  if (!whatsappTouched) setWhatsappTouched(true);
                }}
                onBlur={() => setWhatsappTouched(true)}
                placeholder="03001234567"
                className={`w-full px-3.5 py-2 font-mono text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                  inlineWhatsappError
                    ? 'border-red-400 focus:ring-red-200 focus:border-red-500'
                    : 'border-slate-300 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]'
                }`}
              />
              {inlineWhatsappError ? (
                <p className="mt-1 text-xs font-medium text-red-700">{inlineWhatsappError}</p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Format: <span className="font-mono">03XXXXXXXXX</span> (exact 11 digits, no spaces or dashes).
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Emergency Contact{' '}
                {isDemo ? (
                  <span className="text-red-600">*</span>
                ) : (
                  <span className="text-slate-400 font-normal">(optional)</span>
                )}
              </label>
              <input
                type="tel"
                inputMode="numeric"
                required={isDemo}
                value={emergencyContact}
                onChange={(e) => {
                  setEmergencyContact(e.target.value);
                  if (!emergencyTouched) setEmergencyTouched(true);
                }}
                onBlur={() => setEmergencyTouched(true)}
                placeholder="03001234567"
                className={`w-full px-3.5 py-2 font-mono text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                  inlineEmergencyError
                    ? 'border-red-400 focus:ring-red-200 focus:border-red-500'
                    : 'border-slate-300 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]'
                }`}
              />
              {inlineEmergencyError ? (
                <p className="mt-1 text-xs font-medium text-red-700">{inlineEmergencyError}</p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Parent / guardian mobile: <span className="font-mono">03XXXXXXXXX</span> (11 digits).
                </p>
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

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Calculated Age
              </label>
              <div className="relative">
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  value={
                    dobCheck.age !== null ? `${dobCheck.age} years` : 'Select Date of Birth'
                  }
                  className="w-full pl-3.5 pr-9 py-2 text-sm font-mono font-semibold text-[#0B192C] bg-slate-100 border border-slate-300 rounded-lg cursor-not-allowed"
                />
                <Lock
                  className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
              </div>
            </div>

            {education === 'Other' && (
              <div className="sm:col-span-2">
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
            )}

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                Address <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                maxLength={300}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="City / area"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>

            {/* Locked Selected Demo Class or Course field */}
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#0B192C] mb-1">
                {isDemo ? 'Selected Demo Class' : 'Selected Course'}{' '}
                <span className="text-red-600">*</span>
              </label>
              {isDemo && demoClass ? (
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    value={`${demoClass.courseName} — ${formatDemoDate(demoClass.demoDate)} · ${formatDemoTimeRange(demoClass.startTime, demoClass.endTime)} (Free Demo)`}
                    className="w-full pl-3.5 pr-9 py-2 text-sm font-medium text-[#0B192C] bg-slate-100 border border-slate-300 rounded-lg cursor-not-allowed"
                  />
                  <Lock
                    className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>
              ) : allowCourseChange && availableCourses.length > 1 ? (
                <select
                  required
                  value={selectedCourseId}
                  onChange={(e) => {
                    setSelectedCourseId(e.target.value);
                    if (duplicateInquiryUrl || supportHelpUrl) {
                      setDuplicateInquiryUrl('');
                      setSupportHelpUrl('');
                      setError('');
                    }
                  }}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                >
                  {availableCourses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${c.title} (${c.duration} · ${formatPKR(c.defaultFee)}/mo)`}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    value={
                      activeCourse
                        ? `${activeCourse.title} (${activeCourse.duration} · ${formatPKR(activeCourse.defaultFee)}/mo)`
                        : ''
                    }
                    className="w-full pl-3.5 pr-9 py-2 text-sm font-medium text-[#0B192C] bg-slate-100 border border-slate-300 rounded-lg cursor-not-allowed"
                  />
                  <Lock
                    className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>
              )}
            </div>

            {/* Student Picture Upload with Strict Human Face Detection */}
            <div className="sm:col-span-2 space-y-2">
              <label className="block text-sm font-medium text-[#0B192C]">
                Student Photograph <span className="text-red-600">*</span>
              </label>
              <p className="text-[11px] text-slate-600">
                Upload a <strong>clear, recent, front-facing human photograph</strong> with good
                lighting where <strong>both eyes, nose, mouth, and chin are completely uncovered</strong>.
                Hands on the face, masks, scarves, sunglasses, side profiles, partial or blurred
                faces, bed/room photos, product photos, wallpapers, and landscapes are rejected.
              </p>
              <input
                ref={photoInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                onChange={(e) => void handlePhotoChange(e)}
                className="sr-only"
                id={isDemo ? 'demo-student-photo-input' : 'admission-student-photo-input'}
              />
              {photoPreviewUrl && photoFile ? (
                <div
                  className={`space-y-2.5 p-3.5 border rounded-xl ${
                    photoCheck && !photoCheck.passed
                      ? 'bg-red-50/40 border-red-300'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <img
                      src={photoPreviewUrl}
                      alt="Selected student photograph preview"
                      className={`w-24 h-24 rounded-lg object-cover border bg-white shrink-0 ${
                        photoCheck && !photoCheck.passed ? 'border-red-300' : 'border-slate-300'
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-semibold text-[#0B192C] truncate">
                        {photoFile.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {formatFileSize(photoFile.size)}
                        {photoCheck && photoCheck.width > 0
                          ? ` · ${photoCheck.width}×${photoCheck.height}px`
                          : ''}
                      </p>
                      <button
                        type="button"
                        onClick={() => photoInputRef.current?.click()}
                        className="mt-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {photoCheck && !photoCheck.passed
                          ? 'Upload Another Photograph'
                          : 'Change Photograph'}
                      </button>
                    </div>
                  </div>

                  {photoChecking ? (
                    <div className="flex items-center gap-2 p-2.5 text-xs text-slate-700 bg-white border border-slate-200 rounded-lg">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                      Checking full-face visibility (both eyes, nose, mouth, chin) on device and server...
                    </div>
                  ) : photoCheck ? (
                    !photoCheck.passed ? (
                      <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-900 text-xs space-y-1.5">
                        <div className="flex items-start gap-2 font-semibold">
                          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                          <span>Photograph Rejected — Submission Blocked</span>
                        </div>
                        <p>{photoCheck.rejectionReason}</p>
                        <p className="text-[11px] opacity-85 pt-0.5">
                          Please upload a clear, well-lit, solo front-facing photograph with your
                          eyes, nose, mouth, and chin completely uncovered to continue.
                        </p>
                      </div>
                    ) : (
                      <div
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          photoCheck.status === 'flagged'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        }`}
                      >
                        <div className="flex items-start gap-2 font-semibold">
                          {photoCheck.status === 'flagged' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                          ) : (
                            <Info className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                          )}
                          <span>
                            {photoCheck.status === 'flagged'
                              ? 'Sent for Manual Admin Review — Uncertain Visibility'
                              : 'Full-Face Visibility Passed — Pending Manual Admin Approval'}
                          </span>
                        </div>
                        {photoCheck.warnings.length > 0 && (
                          <ul className="list-disc pl-5 space-y-0.5">
                            {photoCheck.warnings.map((w, i) => (
                              <li key={i}>{w}</li>
                            ))}
                          </ul>
                        )}
                        <p className="text-[11px] opacity-85 pt-0.5">
                          Note: Automated checks confirm only image clarity and unobstructed face
                          visibility — they do not confirm a person&apos;s real identity. Your photo
                          is revalidated on the server on submit and manually reviewed by an
                          authorized administrator.
                        </p>
                      </div>
                    )
                  ) : null}
                </div>
              ) : (
                <label
                  htmlFor={isDemo ? 'demo-student-photo-input' : 'admission-student-photo-input'}
                  className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-3 p-4 border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] bg-slate-50/70 hover:bg-blue-50/40 rounded-xl cursor-pointer transition-colors"
                >
                  <div className="w-11 h-11 rounded-full bg-blue-100 text-[#1D4ED8] flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div className="text-center sm:text-left">
                    <p className="text-sm font-semibold text-[#0B192C]">
                      Upload Student Photograph
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Clear front-facing photo (JPG, JPEG, PNG · Max 5 MB) · Both eyes, nose, mouth
                      &amp; chin uncovered
                    </p>
                  </div>
                </label>
              )}
              {photoError && (!photoCheck || photoCheck.passed) && (
                <p className="text-xs font-medium text-red-700">{photoError}</p>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg space-y-2.5">
              <p className="break-words">{error}</p>
              {supportHelpUrl && !duplicateInquiryUrl && (
                <a
                  href={supportHelpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  Send Reference ID to Support on WhatsApp ({ADMISSIONS_WHATSAPP_NUMBER})
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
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
            {duplicateInquiryUrl ? (
              <a
                href={duplicateInquiryUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                Contact Admissions on WhatsApp ({ADMISSIONS_WHATSAPP_NUMBER})
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : (
              <button
                type="submit"
                disabled={isSubmitBlocked}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed rounded-lg transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                {submitting
                  ? 'Saving to Database...'
                  : photoChecking
                  ? 'Verifying Photo...'
                  : isDemo
                  ? 'Register for Free Demo Class'
                  : 'Submit & Open WhatsApp'}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
