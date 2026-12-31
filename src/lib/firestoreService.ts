import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OperationType, auth, db, handleFirestoreError } from './firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AdmissionApplication,
  AdmissionStatus,
  Course,
  DemoClass,
  DemoClassStatus,
  DemoRegistration,
  FeeRecord,
  InstituteSettings,
  Payment,
  PaymentMethod,
  PhotoVerificationStatus,
  PublicInfo,
  RegistrationType,
  Student,
} from './types';
import {
  cacheAdmissionPhotoBlobUrl,
  cacheDemoImageBlobUrl,
  cacheDemoRegPhotoBlobUrl,
  prepareAdmissionPhotoPayload,
  prepareDemoImagePayload,
} from './submissionFiles';
import { revalidateStudentPhotoOnBackend } from './photoVerification';
import {
  ADMISSION_PHOTO_SCHEME,
  CAMPUS_IMAGE,
  COURSE_IMAGES,
  DEMO_IMAGE_SCHEME,
  DEMO_REG_PHOTO_SCHEME,
  INSTITUTE_MOTTO,
  INSTITUTE_NAME,
  buildDueDate,
  cleanCnicDigits,
  formatCnic,
  formatMonthLabel,
  generateDocId,
  isValidHttpOrUploadUrl,
  normalizeTxKey,
} from './utils';
import {
  DEFAULT_MAX_AGE,
  DEFAULT_MIN_AGE,
  formatDobDisplay,
  getPakistaniPhoneError,
  normalizeAgeBounds,
  validateDobAndAge,
} from './validation';

export const ADMISSIONS_WHATSAPP_NUMBER = '03702389854';
export const ADMISSIONS_WHATSAPP_BASE_URL = 'https://wa.me/923702389854';

export const DEFAULT_SETTINGS: InstituteSettings = {
  instituteName: INSTITUTE_NAME,
  motto: INSTITUTE_MOTTO,
  defaultMonthlyFee: 2000,
  dueDayOfMonth: 10,
  jazzCashTitle: 'LEARN & EARN HUB',
  jazzCashNumber: '03702389854',
  easyPaisaTitle: 'LEARN & EARN HUB',
  easyPaisaNumber: '03702389854',
  paymentInstructions:
    'Send your exact monthly fee via JazzCash or EasyPaisa. Keep the confirmation screenshot showing the Transaction ID and submit it below for admin verification within 24 hours.',
  contactPhone: '+92 300 0000000',
  contactEmail: 'admissions@learnandearnhub.pk',
  address: 'Online Campus — Nationwide, Pakistan',
  studentIdPrefix: 'LEH',
  minAge: DEFAULT_MIN_AGE,
  maxAge: DEFAULT_MAX_AGE,
};

export async function loadPublicInfo(): Promise<PublicInfo | null> {
  try {
    const snap = await getDoc(doc(db, 'publicInfo', 'institute'));
    return snap.exists() ? (snap.data() as PublicInfo) : null;
  } catch {
    return null;
  }
}

export async function loadPublicCourses(): Promise<Course[]> {
  try {
    const q = query(collection(db, 'courses'), where('status', '==', 'active'), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) }))
      .sort((a, b) => a.title.localeCompare(b.title));
  } catch {
    return [];
  }
}

export function subscribePublicCourses(
  onCourses: (courses: Course[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'courses'), where('status', '==', 'active'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) }))
        .sort((a, b) => a.title.localeCompare(b.title));
      onCourses(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function deleteCourseDoc(courseId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'courses', courseId));
    batch.delete(doc(db, 'courseImages', courseId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}`);
  }
}

export function buildAdmissionWhatsAppMessage(app: {
  registrationType?: RegistrationType;
  fullName: string;
  fatherName: string;
  cnic: string;
  whatsappNumber: string;
  dateOfBirth?: string;
  age?: number;
  courseName: string;
  demoDate?: string;
  demoTiming?: string;
  education: string;
  address?: string;
  emergencyContact?: string;
}): string {
  const isDemo = app.registrationType === 'demo';
  const lines = [
    isDemo
      ? 'NEW DEMO CLASS REGISTRATION - LEARN & EARN HUB'
      : 'NEW ADMISSION REQUEST - LEARN & EARN HUB',
    '',
    ...(isDemo ? ['Registration Type: Free Demo Class'] : []),
    `Student Name: ${app.fullName.trim()}`,
    `Father Name: ${app.fatherName.trim()}`,
    `CNIC: ${app.cnic.trim()}`,
    ...(app.dateOfBirth ? [`Date of Birth: ${formatDobDisplay(app.dateOfBirth)} (${app.dateOfBirth})`] : []),
    ...(typeof app.age === 'number' && Number.isFinite(app.age) ? [`Age: ${app.age} years`] : []),
    `WhatsApp Number: ${app.whatsappNumber.trim()}`,
    ...(app.emergencyContact?.trim() ? [`Emergency Contact: ${app.emergencyContact.trim()}`] : []),
    isDemo
      ? `Selected Demo Class: ${app.courseName.trim()}`
      : `Selected Course: ${app.courseName.trim()}`,
    ...(isDemo && app.demoDate ? [`Demo Date: ${app.demoDate}`] : []),
    ...(isDemo && app.demoTiming ? [`Demo Time: ${app.demoTiming}`] : []),
    `Education: ${app.education.trim()}`,
    `Address: ${(app.address || '').trim() || 'Not Provided'}`,
  ];
  return lines.join('\n');
}

export function buildAdmissionWhatsAppUrl(app: {
  registrationType?: RegistrationType;
  fullName: string;
  fatherName: string;
  cnic: string;
  whatsappNumber: string;
  dateOfBirth?: string;
  age?: number;
  courseName: string;
  demoDate?: string;
  demoTiming?: string;
  education: string;
  address?: string;
  emergencyContact?: string;
}): string {
  const message = buildAdmissionWhatsAppMessage(app);
  return `${ADMISSIONS_WHATSAPP_BASE_URL}?text=${encodeURIComponent(message)}`;
}

export class AdmissionDuplicateError extends Error {
  readonly isDemo: boolean;
  readonly cnicFormatted: string;
  readonly courseTitle: string;
  readonly whatsappUrl: string;
  readonly existingStatus?: string;

  constructor(params: {
    message: string;
    isDemo: boolean;
    cnicFormatted: string;
    courseTitle: string;
    existingStatus?: string;
  }) {
    super(params.message);
    this.name = 'AdmissionDuplicateError';
    this.isDemo = params.isDemo;
    this.cnicFormatted = params.cnicFormatted;
    this.courseTitle = params.courseTitle;
    this.existingStatus = params.existingStatus;
    const inquiryText = params.isDemo
      ? `Assalam-o-Alaikum, I tried to register for the Free Demo Class "${params.courseTitle}" with CNIC ${params.cnicFormatted}, and the portal showed an existing registration. Please help me check or update it.`
      : `Assalam-o-Alaikum, I tried to submit an admission request for "${params.courseTitle}" with CNIC ${params.cnicFormatted}, and the portal showed an existing request. Please help me check or update it.`;
    this.whatsappUrl = `${ADMISSIONS_WHATSAPP_BASE_URL}?text=${encodeURIComponent(inquiryText)}`;
  }
}

export class AdmissionPermissionError extends Error {
  readonly code: string;
  readonly admissionId: string;
  readonly courseId: string;
  readonly courseTitle: string;
  readonly supportWhatsappUrl: string;
  readonly signedIn: boolean;
  readonly orphanPhotoDetected: boolean;

  constructor(params: {
    message: string;
    code: string;
    admissionId: string;
    courseId: string;
    courseTitle: string;
    cnicFormatted: string;
    signedIn: boolean;
    orphanPhotoDetected?: boolean;
  }) {
    super(params.message);
    this.name = 'AdmissionPermissionError';
    this.code = params.code;
    this.admissionId = params.admissionId;
    this.courseId = params.courseId;
    this.courseTitle = params.courseTitle;
    this.signedIn = params.signedIn;
    this.orphanPhotoDetected = Boolean(params.orphanPhotoDetected);
    const helpText = `Assalam-o-Alaikum, my admission submission for "${params.courseTitle}" (CNIC ${params.cnicFormatted}, Reference ID: ${params.admissionId}) was rejected by the database with error "${params.code}". Please check this Reference ID in Firestore.`;
    this.supportWhatsappUrl = `${ADMISSIONS_WHATSAPP_BASE_URL}?text=${encodeURIComponent(helpText)}`;
  }
}

const VALID_FIRESTORE_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;

export async function submitAdmissionApplication(input: {
  registrationType?: RegistrationType;
  fullName: string;
  fatherName: string;
  cnic: string;
  whatsappNumber: string;
  dateOfBirth: string;
  course: Course;
  education: string;
  address?: string;
  emergencyContact?: string;
  photoFile: File;
  photoCheck?: {
    passed: boolean;
    status: 'pending_review' | 'flagged' | 'rejected';
    flagCodes: string;
    summary: string;
  };
}): Promise<{ id: string; application: Omit<AdmissionApplication, 'createdAt' | 'updatedAt'> }> {
  const registrationType: RegistrationType = input.registrationType === 'demo' ? 'demo' : 'course';
  const isDemo = registrationType === 'demo';
  const fullName = input.fullName.trim();
  const fatherName = input.fatherName.trim();
  const cnicDigits = cleanCnicDigits(input.cnic);
  const whatsappNumber = input.whatsappNumber.trim();
  const emergencyContact = (input.emergencyContact || '').trim();
  const dateOfBirth = (input.dateOfBirth || '').trim();
  const education = input.education.trim();
  const address = (input.address || '').trim();

  if (fullName.length < 2) {
    throw new Error('Please enter the student full name.');
  }
  if (fatherName.length < 2) {
    throw new Error('Please enter the father name.');
  }
  if (cnicDigits.length !== 13) {
    throw new Error('Please enter a valid 13-digit CNIC / B-Form number (e.g. 35202-1234567-1).');
  }
  const phoneErr = getPakistaniPhoneError('WhatsApp Number', whatsappNumber, true);
  if (phoneErr) {
    throw new Error(phoneErr);
  }
  const emergencyErr = getPakistaniPhoneError('Emergency Contact', emergencyContact, isDemo);
  if (emergencyErr) {
    throw new Error(emergencyErr);
  }
  const publicInfo = await loadPublicInfo();
  const ageBounds = normalizeAgeBounds(publicInfo?.minAge, publicInfo?.maxAge);
  const dobCheck = validateDobAndAge(dateOfBirth, ageBounds.minAge, ageBounds.maxAge);
  if (dobCheck.error || dobCheck.age === null) {
    throw new Error(dobCheck.error || 'Please enter a valid Date of Birth.');
  }
  if (education.length < 2) {
    throw new Error('Please select or enter your education level.');
  }
  if (!input.photoFile) {
    throw new Error('Please upload a student picture (JPG, JPEG, or PNG, max 5 MB).');
  }
  if (!input.photoCheck || !input.photoCheck.passed || input.photoCheck.status === 'rejected') {
    throw new Error(
      'Student photograph verification failed. Please upload a clear front-facing photograph with both eyes, nose, mouth, and chin completely uncovered.'
    );
  }

  // Revalidate photograph on the backend before accepting the registration
  const backendVerdict = await revalidateStudentPhotoOnBackend(input.photoFile);
  if (!backendVerdict.passed || backendVerdict.decision === 'rejected' || backendVerdict.status === 'rejected') {
    throw new Error(
      backendVerdict.rejectionReason ||
        'Backend photograph verification rejected this image. Please upload a clear front-facing photograph with both eyes, nose, mouth, and chin completely uncovered.'
    );
  }

  // Validate and prepare student picture before writing to Firestore
  const preparedPhoto = await prepareAdmissionPhotoPayload(input.photoFile);

  // Re-verify live course status before saving to avoid stale UI state
  const courseRef = doc(db, 'courses', input.course.id);
  const courseSnap = await getDoc(courseRef);
  if (!courseSnap.exists()) {
    throw new Error('This course is no longer available. Please refresh the page.');
  }
  const liveCourse = courseSnap.data() as Omit<Course, 'id'>;
  if (liveCourse.status !== 'active') {
    throw new Error('This course is no longer active.');
  }
  if (!isDemo && liveCourse.admissionsOpen === false) {
    throw new Error('Admissions for this course are currently closed.');
  }

  const cnicFormatted = formatCnic(cnicDigits);
  if (!VALID_FIRESTORE_ID_RE.test(input.course.id)) {
    throw new Error('Invalid course identifier. Please refresh the page and select the course again.');
  }
  const admissionId = isDemo
    ? `${cnicDigits}_${input.course.id}_demo`
    : `${cnicDigits}_${input.course.id}`;
  if (!VALID_FIRESTORE_ID_RE.test(admissionId)) {
    throw new Error('Could not build a valid admission reference ID. Please check your CNIC and course selection.');
  }
  if (
    preparedPhoto.size <= 0 ||
    preparedPhoto.size > 5 * 1024 * 1024 ||
    preparedPhoto.dataUrl.length < 32 ||
    preparedPhoto.dataUrl.length > 900_000 ||
    !(
      preparedPhoto.dataUrl.startsWith('data:image/jpeg;base64,') ||
      preparedPhoto.dataUrl.startsWith('data:image/png;base64,')
    )
  ) {
    throw new Error(
      'Student photograph payload is invalid or exceeds the allowed database size. Please upload a smaller JPG or PNG photo.'
    );
  }
  const photoUrl = `${ADMISSION_PHOTO_SCHEME}${admissionId}`;
  const photoStatus: PhotoVerificationStatus =
    backendVerdict.status === 'flagged' || input.photoCheck.status === 'flagged'
      ? 'flagged'
      : 'pending_review';
  const mergedFlags = Array.from(
    new Set([
      ...backendVerdict.flags,
      ...(input.photoCheck.flagCodes || '')
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean),
    ])
  )
    .join(',')
    .slice(0, 240);
  const payload = {
    registrationType,
    fullName: fullName.slice(0, 120),
    fatherName: fatherName.slice(0, 120),
    cnic: cnicFormatted,
    cnicDigits,
    whatsappNumber: whatsappNumber.slice(0, 24),
    dateOfBirth,
    age: dobCheck.age,
    courseId: input.course.id,
    courseName: liveCourse.title.slice(0, 120),
    courseFee: isDemo ? 0 : Math.max(0, Math.round(Number(liveCourse.defaultFee) || 0)),
    education: education.slice(0, 120),
    address: address.slice(0, 300),
    emergencyContact: emergencyContact.slice(0, 24),
    photoUrl,
    photoStatus,
    photoFlags: mergedFlags,
    photoQualitySummary: (
      backendVerdict.summary ||
      input.photoCheck?.summary ||
      'Pending manual admin photo review. Does not confirm identity.'
    ).slice(0, 400),
    photoVerificationNote: '',
    photoReuploadRequested: false,
    status: 'pending' as const,
    adminNote: '',
    convertedStudentId: '',
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'admissions', admissionId), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'admissionPhotos', admissionId), {
      admissionId,
      cnicDigits,
      courseId: input.course.id,
      mimeType: preparedPhoto.mimeType,
      size: preparedPhoto.size,
      dataUrl: preparedPhoto.dataUrl,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    cacheAdmissionPhotoBlobUrl(admissionId, preparedPhoto.dataUrl);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : '';
    const isAlreadyExists = code === 'already-exists' || msg.includes('already-exists');
    const isPermissionDenied = code === 'permission-denied' || msg.includes('permission-denied');

    if (isAlreadyExists) {
      throw new AdmissionDuplicateError({
        isDemo,
        cnicFormatted,
        courseTitle: liveCourse.title,
        message: isDemo
          ? `A Demo Class registration with CNIC ${cnicFormatted} for "${liveCourse.title}" has already been submitted. If you need to update it, please contact us on WhatsApp (${ADMISSIONS_WHATSAPP_NUMBER}).`
          : `An admission request with CNIC ${cnicFormatted} for "${liveCourse.title}" has already been submitted. If you need to update it, please contact admissions on WhatsApp (${ADMISSIONS_WHATSAPP_NUMBER}).`,
      });
    }

    if (isPermissionDenied) {
      const hasSignedInUser = Boolean(auth.currentUser);
      console.warn('Admission submission rejected by Firestore:', {
        code,
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId,
        admissionId,
        courseId: input.course.id,
        isDemo,
        hasSignedInUser,
        photoMime: preparedPhoto.mimeType,
        photoSize: preparedPhoto.size,
        photoDataUrlLen: preparedPhoto.dataUrl.length,
        age: dobCheck.age,
        hasEmergencyContact: emergencyContact.length > 0,
      });
      // If an authorized admin is currently signed in, verify whether the doc genuinely exists
      // instead of misreporting a rules/validation error as a duplicate admission.
      if (auth.currentUser) {
        let verifiedNonDuplicateError: AdmissionPermissionError | null = null;
        try {
          const existingSnap = await getDoc(doc(db, 'admissions', admissionId));
          if (!existingSnap.exists()) {
            let orphanPhotoExists = false;
            try {
              const photoSnap = await getDoc(doc(db, 'admissionPhotos', admissionId));
              orphanPhotoExists = photoSnap.exists();
            } catch {
              // Ignore secondary diagnostic read errors
            }
            verifiedNonDuplicateError = new AdmissionPermissionError({
              code: code || 'permission-denied',
              admissionId,
              courseId: input.course.id,
              courseTitle: liveCourse.title,
              cnicFormatted,
              signedIn: true,
              orphanPhotoDetected: orphanPhotoExists,
              message: orphanPhotoExists
                ? `Database error (permission-denied): An orphaned photo document (admissionPhotos/${admissionId}) exists WITHOUT a matching admission record (admissions/${admissionId}). This is NOT a duplicate admission. Clear the orphaned photo or verify deployed Firestore rules, then retry.`
                : `Database error (permission-denied): Firestore rejected creating admissions/${admissionId} even though NO matching admission or photo document exists. This is NOT a duplicate admission. Check Firestore rules and field diagnostics (photo MIME: ${preparedPhoto.mimeType}, payload: ${preparedPhoto.dataUrl.length} chars, age: ${dobCheck.age}), then retry.`,
            });
          } else {
            const existingStatus = String(existingSnap.data()?.status || 'pending');
            const statusSuffix =
              existingStatus === 'archived'
                ? ' (currently archived in Admin Dashboard → Admissions)'
                : ` (status: ${existingStatus})`;
            throw new AdmissionDuplicateError({
              isDemo,
              cnicFormatted,
              courseTitle: liveCourse.title,
              existingStatus,
              message: isDemo
                ? `A Demo Class registration with CNIC ${cnicFormatted} for "${liveCourse.title}" has already been submitted${statusSuffix}. If you need to update it, please contact us on WhatsApp (${ADMISSIONS_WHATSAPP_NUMBER}).`
                : `An admission request with CNIC ${cnicFormatted} for "${liveCourse.title}" has already been submitted${statusSuffix}. If you need to update it, please contact admissions on WhatsApp (${ADMISSIONS_WHATSAPP_NUMBER}).`,
            });
          }
        } catch (checkErr) {
          if (checkErr instanceof AdmissionDuplicateError) throw checkErr;
          // Non-admin signed-in user (e.g. student) cannot read admissions PII; continue diagnostics below
        }
        if (verifiedNonDuplicateError) {
          throw verifiedNonDuplicateError;
        }
      }

      // Re-verify live course & age eligibility in case they changed right before commit
      try {
        const latestCourseSnap = await getDoc(courseRef);
        if (!latestCourseSnap.exists()) {
          throw new Error('This course is no longer available. Please refresh the page.');
        }
        const latestCourse = latestCourseSnap.data() as Omit<Course, 'id'>;
        if (latestCourse.status !== 'active') {
          throw new Error('This course is no longer active for admissions.');
        }
        if (!isDemo && latestCourse.admissionsOpen === false) {
          throw new Error('Admissions for this course were just closed.');
        }
        const latestInfo = await loadPublicInfo();
        const latestBounds = normalizeAgeBounds(latestInfo?.minAge, latestInfo?.maxAge);
        const latestAgeCheck = validateDobAndAge(dateOfBirth, latestBounds.minAge, latestBounds.maxAge);
        if (latestAgeCheck.error) {
          throw new Error(latestAgeCheck.error);
        }
      } catch (diagErr) {
        if (
          diagErr instanceof Error &&
          (diagErr.message.includes('course is no longer') ||
            diagErr.message.includes('Admissions for this course') ||
            diagErr.message.includes('Not eligible:'))
        ) {
          throw diagErr;
        }
      }

      // Do NOT falsely claim a duplicate when existence cannot be confirmed by an unauthenticated browser.
      throw new AdmissionPermissionError({
        code: code || 'permission-denied',
        admissionId,
        courseId: input.course.id,
        courseTitle: liveCourse.title,
        cnicFormatted,
        signedIn: hasSignedInUser,
        message: `Database error (${code || 'permission-denied'}): Firestore rejected this admission write for Reference ID ${admissionId}. Because public browsers cannot read private admission records to confirm existence, this is NOT confirmed as a duplicate admission — it may be caused by a Firestore security rule rejection, an orphaned photo document (admissionPhotos/${admissionId}), or an existing record (admissions/${admissionId}). Please contact admissions on WhatsApp (${ADMISSIONS_WHATSAPP_NUMBER}) with Reference ID ${admissionId}, or ask the Owner to inspect it in Firebase Console / while signed into the portal.`,
      });
    }

    handleFirestoreError(err, OperationType.CREATE, `admissions/${admissionId}`);
  }

  return {
    id: admissionId,
    application: { id: admissionId, ...payload },
  };
}

export async function reviewAdmissionPhoto(params: {
  admissionId: string;
  photoStatus: Extract<PhotoVerificationStatus, 'approved' | 'rejected' | 'reupload_requested'>;
  note?: string;
  reviewedBy: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'admissions', params.admissionId), {
      photoStatus: params.photoStatus,
      photoVerificationNote: (params.note || '').trim().slice(0, 400),
      photoReuploadRequested: params.photoStatus === 'reupload_requested',
      photoReviewedBy: params.reviewedBy.trim().slice(0, 128),
      photoReviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `admissions/${params.admissionId}`);
  }
}

export async function updateAdmissionStatus(params: {
  admissionId: string;
  status: AdmissionStatus;
  adminNote?: string;
  convertedStudentId?: string;
  courseId?: string;
  courseName?: string;
  courseFee?: number;
  batchId?: string;
  batchName?: string;
  classDays?: string;
  classTiming?: string;
}): Promise<void> {
  try {
    const patch: Record<string, unknown> = {
      status: params.status,
      updatedAt: serverTimestamp(),
    };
    if (params.adminNote !== undefined) {
      patch.adminNote = params.adminNote.trim().slice(0, 500);
    }
    if (params.convertedStudentId !== undefined) {
      patch.convertedStudentId = params.convertedStudentId.trim().slice(0, 32);
    }
    if (params.courseId !== undefined && params.courseId.trim()) {
      patch.courseId = params.courseId.trim().slice(0, 128);
    }
    if (params.courseName !== undefined && params.courseName.trim()) {
      patch.courseName = params.courseName.trim().slice(0, 120);
    }
    if (params.courseFee !== undefined && Number.isFinite(params.courseFee)) {
      patch.courseFee = Math.max(0, Math.round(params.courseFee));
    }
    if (params.batchId !== undefined) {
      patch.batchId = params.batchId.trim().slice(0, 128);
    }
    if (params.batchName !== undefined) {
      patch.batchName = params.batchName.trim().slice(0, 120);
    }
    if (params.classDays !== undefined) {
      patch.classDays = params.classDays.trim().slice(0, 80);
    }
    if (params.classTiming !== undefined) {
      patch.classTiming = params.classTiming.trim().slice(0, 100);
    }
    await updateDoc(doc(db, 'admissions', params.admissionId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `admissions/${params.admissionId}`);
  }
}

export async function updateAdmissionDetails(params: {
  admissionId: string;
  fullName: string;
  fatherName: string;
  whatsappNumber: string;
  education: string;
  address?: string;
  status: AdmissionStatus;
  adminNote?: string;
  courseId?: string;
  courseName?: string;
  courseFee?: number;
  batchId?: string;
  batchName?: string;
  classDays?: string;
  classTiming?: string;
}): Promise<void> {
  try {
    const patch: Record<string, unknown> = {
      fullName: params.fullName.trim().slice(0, 120),
      fatherName: params.fatherName.trim().slice(0, 120),
      whatsappNumber: params.whatsappNumber.trim().slice(0, 24),
      education: params.education.trim().slice(0, 120),
      address: (params.address || '').trim().slice(0, 300),
      status: params.status,
      adminNote: (params.adminNote || '').trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    };
    if (params.courseId !== undefined && params.courseId.trim()) {
      patch.courseId = params.courseId.trim().slice(0, 128);
    }
    if (params.courseName !== undefined && params.courseName.trim()) {
      patch.courseName = params.courseName.trim().slice(0, 120);
    }
    if (params.courseFee !== undefined && Number.isFinite(params.courseFee)) {
      patch.courseFee = Math.max(0, Math.round(params.courseFee));
    }
    if (params.batchId !== undefined) {
      patch.batchId = params.batchId.trim().slice(0, 128);
    }
    if (params.batchName !== undefined) {
      patch.batchName = params.batchName.trim().slice(0, 120);
    }
    if (params.classDays !== undefined) {
      patch.classDays = params.classDays.trim().slice(0, 80);
    }
    if (params.classTiming !== undefined) {
      patch.classTiming = params.classTiming.trim().slice(0, 100);
    }
    await updateDoc(doc(db, 'admissions', params.admissionId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `admissions/${params.admissionId}`);
  }
}

export async function deleteAdmissionDoc(admissionId: string): Promise<void> {
  try {
    // Delete both parent admission and paired photo atomically so no orphaned photo doc can block re-submission
    const batch = writeBatch(db);
    batch.delete(doc(db, 'admissions', admissionId));
    batch.delete(doc(db, 'admissionPhotos', admissionId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `admissions/${admissionId}`);
  }
}

export async function deleteBatchDoc(batchId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'batches', batchId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `batches/${batchId}`);
  }
}

export async function deleteAssignmentDoc(assignmentId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'assignments', assignmentId));
    batch.delete(doc(db, 'assignmentFiles', assignmentId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `assignments/${assignmentId}`);
  }
}

export async function deleteStudentDoc(studentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'students', studentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `students/${studentId}`);
  }
}

export async function deleteNotificationDoc(notificationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `notifications/${notificationId}`);
  }
}

export async function loadInstituteSettings(): Promise<InstituteSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'institute'));
    if (snap.exists()) {
      const loaded = { ...DEFAULT_SETTINGS, ...(snap.data() as Partial<InstituteSettings>) };
      const normalizeAccountNumber = (val: string | undefined) => {
        const clean = (val || '').trim();
        return !clean || clean.toLowerCase() === 'configure in settings' ? '03702389854' : clean;
      };
      const bounds = normalizeAgeBounds(loaded.minAge, loaded.maxAge);
      return {
        ...loaded,
        jazzCashNumber: normalizeAccountNumber(loaded.jazzCashNumber),
        easyPaisaNumber: normalizeAccountNumber(loaded.easyPaisaNumber),
        minAge: bounds.minAge,
        maxAge: bounds.maxAge,
      };
    }
    return DEFAULT_SETTINGS;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/institute');
  }
}

export async function saveInstituteSettings(settings: InstituteSettings): Promise<void> {
  const ageBounds = normalizeAgeBounds(settings.minAge, settings.maxAge);
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'institute'), {
      instituteName: settings.instituteName.trim().slice(0, 120),
      motto: settings.motto.trim().slice(0, 200),
      defaultMonthlyFee: Math.max(0, Math.round(Number(settings.defaultMonthlyFee) || 2000)),
      dueDayOfMonth: Math.max(1, Math.min(28, Math.round(Number(settings.dueDayOfMonth) || 10))),
      jazzCashTitle: settings.jazzCashTitle.trim().slice(0, 120),
      jazzCashNumber: settings.jazzCashNumber.trim().slice(0, 40),
      easyPaisaTitle: settings.easyPaisaTitle.trim().slice(0, 120),
      easyPaisaNumber: settings.easyPaisaNumber.trim().slice(0, 40),
      paymentInstructions: (settings.paymentInstructions || '').trim().slice(0, 600),
      contactPhone: settings.contactPhone.trim().slice(0, 40),
      contactEmail: settings.contactEmail.trim().slice(0, 160),
      address: (settings.address || '').trim().slice(0, 240),
      studentIdPrefix: (settings.studentIdPrefix || 'LEH').trim().toUpperCase().slice(0, 16),
      minAge: ageBounds.minAge,
      maxAge: ageBounds.maxAge,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'publicInfo', 'institute'), {
      instituteName: settings.instituteName.trim().slice(0, 120),
      motto: settings.motto.trim().slice(0, 200),
      contactPhone: settings.contactPhone.trim().slice(0, 40),
      contactEmail: settings.contactEmail.trim().slice(0, 160),
      address: (settings.address || '').trim().slice(0, 240),
      supportHours: 'Mon – Sat, 9:00 AM – 8:00 PM PKT',
      minAge: ageBounds.minAge,
      maxAge: ageBounds.maxAge,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/institute');
  }
}

// One-time starter courses setup triggered explicitly by admin
export async function seedStarterCourses(): Promise<void> {
  const starter: Array<Omit<Course, 'id' | 'createdAt' | 'updatedAt'>> = [
    {
      title: 'Full-Stack Web Development',
      code: 'WEB-101',
      category: 'Software Engineering',
      duration: '6 Months',
      schedule: 'Mon – Thu · 8:00 PM PKT',
      description: 'Build responsive websites and full-stack web applications with HTML, CSS, JavaScript, React, and cloud databases.',
      defaultFee: 2000,
      imageUrl: COURSE_IMAGES.web,
      status: 'active',
      admissionsOpen: true,
      allowCourseChange: false,
    },
    {
      title: 'Graphic Design & Branding',
      code: 'GRD-102',
      category: 'Design & Media',
      duration: '4 Months',
      schedule: 'Tue – Fri · 6:00 PM PKT',
      description: 'Master typography, logo systems, social media campaigns, Adobe Photoshop, Illustrator, and freelance client workflows.',
      defaultFee: 2000,
      imageUrl: COURSE_IMAGES.design,
      status: 'active',
      admissionsOpen: true,
      allowCourseChange: false,
    },
    {
      title: 'Digital Marketing & Freelancing',
      code: 'MKT-103',
      category: 'Business Growth',
      duration: '3 Months',
      schedule: 'Mon – Wed · 7:00 PM PKT',
      description: 'Learn SEO, Meta and Google ads, content planning, analytics reporting, and winning international freelance contracts.',
      defaultFee: 2000,
      imageUrl: COURSE_IMAGES.marketing,
      status: 'active',
      admissionsOpen: true,
      allowCourseChange: false,
    },
    {
      title: 'Office Management & E-Commerce',
      code: 'ECM-104',
      category: 'Productivity',
      duration: '3 Months',
      schedule: 'Sat – Sun · 4:00 PM PKT',
      description: 'Practical training in Excel dashboards, Word/PowerPoint documentation, Shopify store setup, and online order operations.',
      defaultFee: 2000,
      imageUrl: CAMPUS_IMAGE,
      status: 'active',
      admissionsOpen: true,
      allowCourseChange: false,
    },
  ];

  try {
    const batch = writeBatch(db);
    for (const c of starter) {
      const id = c.code.toLowerCase();
      batch.set(doc(db, 'courses', id), {
        ...c,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'courses');
  }
}

export async function generateMonthlyFeesForStudents(
  students: Student[],
  monthKey: string,
  dueDay: number
): Promise<{ created: number; skipped: number }> {
  let created = 0;
  let skipped = 0;
  const year = Number(monthKey.split('-')[0]) || new Date().getFullYear();
  const monthLabel = formatMonthLabel(monthKey);
  const dueDate = buildDueDate(monthKey, dueDay);

  try {
    // Load existing fee records for this month once to avoid duplicates
    const existingSnap = await getDocs(
      query(collection(db, 'feeRecords'), where('month', '==', monthKey), limit(500))
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));

    const batch = writeBatch(db);
    for (const s of students) {
      if (s.status !== 'active') continue;
      const feeId = `${s.studentId}_${monthKey}`;
      if (existingIds.has(feeId)) {
        skipped += 1;
        continue;
      }
      const totalFee = Math.max(0, s.monthlyFee - s.discount);
      batch.set(doc(db, 'feeRecords', feeId), {
        studentId: s.studentId,
        authUid: s.authUid || '',
        studentName: s.fullName,
        courseName: s.courseName,
        batchName: s.batchName,
        month: monthKey,
        year,
        monthLabel,
        baseFee: s.monthlyFee,
        discount: s.discount,
        scholarshipNote: s.scholarshipNote || '',
        totalFee,
        approvedPaid: 0,
        remainingFee: totalFee,
        dueDate,
        status: totalFee === 0 ? 'paid' : 'unpaid',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      created += 1;
    }
    if (created > 0) {
      await batch.commit();
    }
    return { created, skipped };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'feeRecords');
  }
}

export async function submitManualPaymentProof(params: {
  paymentId?: string;
  fee: FeeRecord;
  student: Student;
  authUid: string;
  method: PaymentMethod;
  amount: number;
  transactionId: string;
  paymentDate: string;
  screenshotUrl: string;
  screenshotName: string;
  screenshotMimeType?: string;
  screenshotSize?: number;
  screenshotStoragePath?: string;
}): Promise<void> {
  const txKey = normalizeTxKey(params.transactionId);
  if (txKey.length < 4) {
    throw new Error('Please enter a valid Transaction ID (at least 4 characters).');
  }
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  // Pre-check duplicate transaction ID for clear user feedback before atomic batch
  try {
    const existingLock = await getDoc(doc(db, 'transactionIds', txKey));
    if (existingLock.exists()) {
      throw new Error(
        `Transaction ID "${params.transactionId.trim()}" has already been submitted. Duplicate transaction IDs are not allowed.`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been submitted')) {
      throw err;
    }
  }

  const paymentId = params.paymentId || generateDocId('pay');

  try {
    const batch = writeBatch(db);

    // 1. Atomic transaction ID lock (fails if already exists)
    batch.set(doc(db, 'transactionIds', txKey), {
      transactionId: params.transactionId.trim().slice(0, 64),
      paymentId,
      studentId: params.student.studentId,
      authUid: params.authUid,
      createdAt: serverTimestamp(),
    });

    // 2. Payment proof strictly in under_review state (never auto-approved)
    batch.set(doc(db, 'payments', paymentId), {
      feeId: params.fee.id,
      studentId: params.student.studentId,
      authUid: params.authUid,
      studentName: params.student.fullName,
      courseName: params.student.courseName,
      month: params.fee.month,
      monthLabel: params.fee.monthLabel,
      method: params.method,
      amount: Math.round(params.amount),
      transactionId: params.transactionId.trim().slice(0, 64),
      transactionIdKey: txKey,
      paymentDate: params.paymentDate,
      screenshotUrl: params.screenshotUrl,
      screenshotName: params.screenshotName.slice(0, 180),
      ...(params.screenshotMimeType ? { screenshotMimeType: params.screenshotMimeType.slice(0, 80) } : {}),
      ...(typeof params.screenshotSize === 'number' && params.screenshotSize > 0
        ? { screenshotSize: Math.round(params.screenshotSize) }
        : {}),
      ...(params.screenshotStoragePath ? { screenshotStoragePath: params.screenshotStoragePath.slice(0, 300) } : {}),
      status: 'under_review',
      rejectionReason: '',
      reviewedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3. Mark fee status as under_review
    batch.update(doc(db, 'feeRecords', params.fee.id), {
      status: 'under_review',
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    if (err instanceof Error && err.message.includes('already-exists')) {
      throw new Error('This Transaction ID has already been used for another payment.');
    }
    handleFirestoreError(err, OperationType.WRITE, 'payments');
  }
}

export async function adminApprovePayment(params: {
  payment: Payment;
  adminUid: string;
}): Promise<void> {
  const { payment, adminUid } = params;
  if (payment.status !== 'under_review') {
    throw new Error('This payment has already been reviewed and cannot be approved again.');
  }

  try {
    const feeRef = doc(db, 'feeRecords', payment.feeId);
    const feeSnap = await getDoc(feeRef);
    if (!feeSnap.exists()) {
      throw new Error('Associated monthly fee record was not found.');
    }
    const fee = feeSnap.data() as Omit<FeeRecord, 'id'>;
    const newApprovedPaid = Math.round(fee.approvedPaid + payment.amount);
    const newRemaining = Math.max(0, Math.round(fee.totalFee - newApprovedPaid));
    const newStatus =
      newRemaining === 0
        ? 'paid'
        : newApprovedPaid > 0
        ? 'partially_paid'
        : 'unpaid';

    const notifId = generateDocId('ntf');
    const batch = writeBatch(db);

    batch.update(doc(db, 'payments', payment.id), {
      status: 'approved',
      rejectionReason: '',
      reviewedBy: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(feeRef, {
      approvedPaid: newApprovedPaid,
      remainingFee: newRemaining,
      status: newStatus,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'notifications', notifId), {
      studentId: payment.studentId,
      authUid: payment.authUid,
      title: 'Fee Payment Approved',
      message: `Your payment of Rs. ${payment.amount.toLocaleString('en-PK')} (${payment.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'}, TID: ${payment.transactionId}) for ${payment.monthLabel} has been approved. Remaining balance: Rs. ${newRemaining.toLocaleString('en-PK')}.`,
      type: 'payment',
      read: false,
      relatedId: payment.feeId,
      relatedType: 'fee',
      createdBy: adminUid,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function adminRejectPayment(params: {
  payment: Payment;
  adminUid: string;
  reason: string;
}): Promise<void> {
  const { payment, adminUid, reason } = params;
  if (payment.status !== 'under_review') {
    throw new Error('This payment has already been reviewed.');
  }
  const cleanReason = reason.trim().slice(0, 400);
  if (cleanReason.length < 3) {
    throw new Error('Please provide a clear rejection reason for the student.');
  }

  try {
    const feeRef = doc(db, 'feeRecords', payment.feeId);
    const feeSnap = await getDoc(feeRef);
    const fee = feeSnap.exists() ? (feeSnap.data() as Omit<FeeRecord, 'id'>) : null;
    const restoredStatus = fee
      ? fee.remainingFee === 0
        ? 'paid'
        : fee.approvedPaid > 0
        ? 'partially_paid'
        : 'unpaid'
      : 'unpaid';

    const notifId = generateDocId('ntf');
    const batch = writeBatch(db);

    batch.update(doc(db, 'payments', payment.id), {
      status: 'rejected',
      rejectionReason: cleanReason,
      reviewedBy: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (fee) {
      batch.update(feeRef, {
        status: restoredStatus,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'notifications', notifId), {
      studentId: payment.studentId,
      authUid: payment.authUid,
      title: 'Payment Proof Rejected',
      message: `Your payment submission (TID: ${payment.transactionId}) for ${payment.monthLabel} was rejected. Reason: ${cleanReason}`,
      type: 'payment',
      read: false,
      relatedId: payment.feeId,
      relatedType: 'fee',
      createdBy: adminUid,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function createContactInquiry(input: {
  name: string;
  phone: string;
  email?: string;
  message: string;
}): Promise<void> {
  const id = generateDocId('msg');
  try {
    await setDoc(doc(db, 'contactMessages', id), {
      name: input.name.trim().slice(0, 120),
      phone: input.phone.trim().slice(0, 24),
      email: (input.email || '').trim().slice(0, 160),
      message: input.message.trim().slice(0, 1000),
      status: 'new',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'contactMessages');
  }
}

export async function createPasswordResetRequest(input: {
  cnic: string;
  phone?: string;
  note?: string;
}): Promise<void> {
  const id = generateDocId('rst');
  try {
    await setDoc(doc(db, 'passwordResetRequests', id), {
      cnic: input.cnic.trim().slice(0, 20),
      phone: (input.phone || '').trim().slice(0, 24),
      note: (input.note || '').trim().slice(0, 300),
      status: 'pending',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'passwordResetRequests');
  }
}

export async function updateStudentFeeRecord(params: {
  feeId: string;
  baseFee: number;
  discount: number;
  scholarshipNote: string;
  approvedPaid: number;
  dueDate: string;
}): Promise<void> {
  const totalFee = Math.max(0, Math.round(params.baseFee - params.discount));
  const remainingFee = Math.max(0, Math.round(totalFee - params.approvedPaid));
  const status =
    remainingFee === 0
      ? 'paid'
      : params.approvedPaid > 0
      ? 'partially_paid'
      : 'unpaid';
  try {
    await updateDoc(doc(db, 'feeRecords', params.feeId), {
      baseFee: Math.round(params.baseFee),
      discount: Math.round(params.discount),
      scholarshipNote: params.scholarshipNote.trim().slice(0, 200),
      totalFee,
      approvedPaid: Math.round(params.approvedPaid),
      remainingFee,
      dueDate: params.dueDate,
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `feeRecords/${params.feeId}`);
  }
}

/* ==================== FREE DEMO CLASSES ==================== */

function sortDemoClasses(list: DemoClass[]): DemoClass[] {
  return [...list].sort((a, b) => {
    const dateCmp = (a.demoDate || '').localeCompare(b.demoDate || '');
    if (dateCmp !== 0) return dateCmp;
    return (a.startTime || '').localeCompare(b.startTime || '');
  });
}

function getCreatedAtMillis(item: { createdAt?: unknown }): number {
  const ts = item.createdAt;
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (ts && typeof ts === 'object' && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export function subscribePublicDemoClasses(
  onList: (items: DemoClass[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'demoClasses'), where('status', '==', 'published'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DemoClass, 'id'>) }));
      onList(sortDemoClasses(items));
    },
    (err) => onError?.(err)
  );
}

export function subscribeAdminDemoClasses(
  onList: (items: DemoClass[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'demoClasses'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DemoClass, 'id'>) }));
      onList(sortDemoClasses(items));
    },
    (err) => onError?.(err)
  );
}

export function subscribeDemoRegistrations(
  onList: (items: DemoRegistration[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'demoRegistrations'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DemoRegistration, 'id'>) }))
        .sort((a, b) => getCreatedAtMillis(b) - getCreatedAtMillis(a));
      onList(items);
    },
    (err) => onError?.(err)
  );
}

export async function saveDemoClassDoc(params: {
  editingId?: string;
  courseName: string;
  description: string;
  demoDate: string;
  startTime: string;
  endTime: string;
  status: DemoClassStatus;
  imageUrl?: string;
  imageFile?: File | null;
}): Promise<string> {
  const courseName = params.courseName.trim().slice(0, 120);
  const description = params.description.trim().slice(0, 800);
  const demoDate = params.demoDate.trim();
  const startTime = params.startTime.trim();
  const endTime = params.endTime.trim();

  if (courseName.length < 2) throw new Error('Course Name must be at least 2 characters.');
  if (description.length < 5) throw new Error('Course Description must be at least 5 characters.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(demoDate)) throw new Error('Please choose a valid Demo Date.');
  if (!/^\d{2}:\d{2}$/.test(startTime)) throw new Error('Please choose a valid Demo Start Time.');
  if (!/^\d{2}:\d{2}$/.test(endTime)) throw new Error('Please choose a valid Demo End Time.');
  if (endTime <= startTime) throw new Error('Demo End Time must be later than Demo Start Time.');

  const demoId = params.editingId || generateDocId('demo');
  let finalImageUrl = (params.imageUrl || '').trim();
  let preparedImage: { mimeType: 'image/jpeg' | 'image/png'; size: number; dataUrl: string } | null = null;

  if (params.imageFile) {
    preparedImage = await prepareDemoImagePayload(params.imageFile);
    finalImageUrl = `${DEMO_IMAGE_SCHEME}${demoId}`;
  } else if (
    finalImageUrl &&
    !isValidHttpOrUploadUrl(finalImageUrl) &&
    !finalImageUrl.startsWith(DEMO_IMAGE_SCHEME)
  ) {
    throw new Error('Course Image URL must start with https:// or be an uploaded JPG/PNG image.');
  }

  if (!finalImageUrl) {
    finalImageUrl = COURSE_IMAGES.design;
  }

  try {
    const batch = writeBatch(db);
    const demoRef = doc(db, 'demoClasses', demoId);
    const payload = {
      courseName,
      description,
      imageUrl: finalImageUrl.slice(0, 300),
      demoDate,
      startTime,
      endTime,
      status: params.status,
      updatedAt: serverTimestamp(),
    };

    if (params.editingId) {
      batch.update(demoRef, payload);
    } else {
      batch.set(demoRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }

    if (preparedImage) {
      const imgRef = doc(db, 'demoClassImages', demoId);
      // Use set without merge on create or replace so updated image replaces cleanly;
      // check existing image doc only when editing so createdAt stays immutable on update.
      if (params.editingId) {
        const existingImg = await getDoc(imgRef);
        if (existingImg.exists()) {
          batch.update(imgRef, {
            demoClassId: demoId,
            mimeType: preparedImage.mimeType,
            size: preparedImage.size,
            dataUrl: preparedImage.dataUrl,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(imgRef, {
            demoClassId: demoId,
            mimeType: preparedImage.mimeType,
            size: preparedImage.size,
            dataUrl: preparedImage.dataUrl,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        batch.set(imgRef, {
          demoClassId: demoId,
          mimeType: preparedImage.mimeType,
          size: preparedImage.size,
          dataUrl: preparedImage.dataUrl,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();

    if (preparedImage) {
      cacheDemoImageBlobUrl(demoId, preparedImage.dataUrl);
    }
    return demoId;
  } catch (err) {
    handleFirestoreError(
      err,
      params.editingId ? OperationType.UPDATE : OperationType.CREATE,
      `demoClasses/${demoId}`
    );
  }
}

export async function setDemoClassStatus(demoClassId: string, status: DemoClassStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'demoClasses', demoClassId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `demoClasses/${demoClassId}`);
  }
}

export async function deleteDemoClassDoc(demoClassId: string, registrationIds: string[] = []): Promise<void> {
  try {
    await deleteDoc(doc(db, 'demoClasses', demoClassId));
    try {
      await deleteDoc(doc(db, 'demoClassImages', demoClassId));
    } catch {
      // Ignore if no uploaded image document existed
    }
    for (const regId of registrationIds) {
      try {
        await deleteDoc(doc(db, 'demoRegistrations', regId));
      } catch {
        // Best-effort cleanup of linked registrations
      }
      try {
        await deleteDoc(doc(db, 'demoRegistrationPhotos', regId));
      } catch {
        // Ignore if no uploaded registration photo existed
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `demoClasses/${demoClassId}`);
  }
}

export async function submitFullDemoRegistration(input: {
  demoClass: DemoClass;
  fullName: string;
  fatherName: string;
  cnic: string;
  whatsappNumber: string;
  dateOfBirth: string;
  education: string;
  address?: string;
  emergencyContact: string;
  photoFile: File;
  photoCheck?: {
    passed: boolean;
    status: 'pending_review' | 'flagged' | 'rejected';
    flagCodes: string;
    summary: string;
  };
}): Promise<{ id: string; registration: Omit<DemoRegistration, 'createdAt' | 'updatedAt'> }> {
  const fullName = input.fullName.trim();
  const fatherName = input.fatherName.trim();
  const cnicDigits = cleanCnicDigits(input.cnic);
  const whatsappNumber = input.whatsappNumber.trim();
  const dateOfBirth = (input.dateOfBirth || '').trim();
  const education = input.education.trim();
  const address = (input.address || '').trim();
  const emergencyContact = input.emergencyContact.trim();

  if (fullName.length < 2) {
    throw new Error('Please enter the student full name.');
  }
  if (fatherName.length < 2) {
    throw new Error('Please enter the father name.');
  }
  if (cnicDigits.length !== 13) {
    throw new Error('Please enter a valid 13-digit CNIC / B-Form number (e.g. 35202-1234567-1).');
  }
  const phoneErr = getPakistaniPhoneError('WhatsApp Number', whatsappNumber, true);
  if (phoneErr) {
    throw new Error(phoneErr);
  }
  const emergencyErr = getPakistaniPhoneError('Emergency Contact', emergencyContact, true);
  if (emergencyErr) {
    throw new Error(emergencyErr);
  }
  const publicInfo = await loadPublicInfo();
  const ageBounds = normalizeAgeBounds(publicInfo?.minAge, publicInfo?.maxAge);
  const dobCheck = validateDobAndAge(dateOfBirth, ageBounds.minAge, ageBounds.maxAge);
  if (dobCheck.error || dobCheck.age === null) {
    throw new Error(dobCheck.error || 'Please enter a valid Date of Birth.');
  }
  if (education.length < 2) {
    throw new Error('Please select or enter your education level.');
  }
  if (!input.photoFile) {
    throw new Error('Please upload a clear student photograph (JPG, JPEG, or PNG, max 5 MB).');
  }
  if (!input.photoCheck || !input.photoCheck.passed || input.photoCheck.status === 'rejected') {
    throw new Error(
      'Student photograph verification failed. Please upload a clear front-facing photograph with both eyes, nose, mouth, and chin completely uncovered.'
    );
  }

  // Revalidate photograph on the backend before accepting the demo registration
  const backendVerdict = await revalidateStudentPhotoOnBackend(input.photoFile);
  if (!backendVerdict.passed || backendVerdict.decision === 'rejected' || backendVerdict.status === 'rejected') {
    throw new Error(
      backendVerdict.rejectionReason ||
        'Backend photograph verification rejected this image. Please upload a clear front-facing photograph with both eyes, nose, mouth, and chin completely uncovered.'
    );
  }

  const whatsappDigits = whatsappNumber;
  const preparedPhoto = await prepareAdmissionPhotoPayload(input.photoFile);

  // Re-verify live demo class status
  const demoRef = doc(db, 'demoClasses', input.demoClass.id);
  const demoSnap = await getDoc(demoRef);
  if (!demoSnap.exists()) {
    throw new Error('This demo class is no longer available. Please refresh the page.');
  }
  const liveDemo = demoSnap.data() as Omit<DemoClass, 'id'>;
  if (liveDemo.status !== 'published') {
    throw new Error('This demo class is no longer open for registration.');
  }

  const cnicFormatted = formatCnic(cnicDigits);
  const registrationId = `${input.demoClass.id}_${cnicDigits}`;
  const photoUrl = `${DEMO_REG_PHOTO_SCHEME}${registrationId}`;
  const photoStatus: PhotoVerificationStatus =
    backendVerdict.status === 'flagged' || input.photoCheck.status === 'flagged'
      ? 'flagged'
      : 'pending_review';
  const mergedFlags = Array.from(
    new Set([
      ...backendVerdict.flags,
      ...(input.photoCheck.flagCodes || '')
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean),
    ])
  )
    .join(',')
    .slice(0, 240);

  const payload = {
    registrationType: 'demo' as const,
    demoClassId: input.demoClass.id,
    courseName: liveDemo.courseName.slice(0, 120),
    demoDate: liveDemo.demoDate,
    startTime: liveDemo.startTime,
    endTime: liveDemo.endTime,
    studentName: fullName.slice(0, 120),
    fullName: fullName.slice(0, 120),
    fatherName: fatherName.slice(0, 120),
    cnic: cnicFormatted,
    cnicDigits,
    whatsappNumber: whatsappNumber.slice(0, 24),
    whatsappDigits,
    dateOfBirth,
    age: dobCheck.age,
    education: education.slice(0, 120),
    address: address.slice(0, 300),
    emergencyContact: emergencyContact.slice(0, 24),
    photoUrl,
    photoStatus,
    photoFlags: mergedFlags,
    photoQualitySummary: (
      backendVerdict.summary ||
      input.photoCheck?.summary ||
      'Pending manual admin photo review. Does not confirm identity.'
    ).slice(0, 400),
    photoVerificationNote: '',
    photoReuploadRequested: false,
    status: 'pending' as const,
    adminNote: '',
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'demoRegistrations', registrationId), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'demoRegistrationPhotos', registrationId), {
      registrationId,
      demoClassId: input.demoClass.id,
      cnicDigits,
      mimeType: preparedPhoto.mimeType,
      size: preparedPhoto.size,
      dataUrl: preparedPhoto.dataUrl,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    cacheDemoRegPhotoBlobUrl(registrationId, preparedPhoto.dataUrl);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : '';
    if (
      code === 'permission-denied' ||
      code === 'already-exists' ||
      msg.includes('permission-denied') ||
      msg.includes('already-exists')
    ) {
      throw new Error(
        `A demo class registration with CNIC ${cnicFormatted} for "${liveDemo.courseName}" already exists, or this demo class is no longer published.`
      );
    }
    handleFirestoreError(err, OperationType.CREATE, `demoRegistrations/${registrationId}`);
  }

  return {
    id: registrationId,
    registration: { id: registrationId, ...payload },
  };
}

export async function reviewDemoRegistrationPhoto(params: {
  registrationId: string;
  photoStatus: Extract<PhotoVerificationStatus, 'approved' | 'rejected' | 'reupload_requested'>;
  note?: string;
  reviewedBy: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'demoRegistrations', params.registrationId), {
      photoStatus: params.photoStatus,
      photoVerificationNote: (params.note || '').trim().slice(0, 400),
      photoReuploadRequested: params.photoStatus === 'reupload_requested',
      photoReviewedBy: params.reviewedBy.trim().slice(0, 128),
      photoReviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `demoRegistrations/${params.registrationId}`);
  }
}

export async function updateDemoRegistrationStatus(params: {
  registrationId: string;
  status: AdmissionStatus;
  adminNote?: string;
}): Promise<void> {
  try {
    const patch: Record<string, unknown> = {
      status: params.status,
      updatedAt: serverTimestamp(),
    };
    if (params.adminNote !== undefined) {
      patch.adminNote = params.adminNote.trim().slice(0, 500);
    }
    await updateDoc(doc(db, 'demoRegistrations', params.registrationId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `demoRegistrations/${params.registrationId}`);
  }
}

export async function updateDemoRegistrationDetails(params: {
  registrationId: string;
  fullName: string;
  fatherName?: string;
  whatsappNumber: string;
  education?: string;
  address?: string;
  emergencyContact?: string;
  status: AdmissionStatus;
  adminNote?: string;
}): Promise<void> {
  const cleanName = params.fullName.trim().slice(0, 120);
  const cleanPhone = params.whatsappNumber.trim().slice(0, 24);
  const whatsappDigits = cleanPhone.replace(/\D/g, '').slice(0, 15);
  try {
    const patch: Record<string, unknown> = {
      studentName: cleanName,
      fullName: cleanName,
      whatsappNumber: cleanPhone,
      whatsappDigits,
      status: params.status,
      adminNote: (params.adminNote || '').trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    };
    if (params.fatherName !== undefined) patch.fatherName = params.fatherName.trim().slice(0, 120);
    if (params.education !== undefined) patch.education = params.education.trim().slice(0, 120);
    if (params.address !== undefined) patch.address = params.address.trim().slice(0, 300);
    if (params.emergencyContact !== undefined) {
      patch.emergencyContact = params.emergencyContact.trim().slice(0, 24);
    }
    await updateDoc(doc(db, 'demoRegistrations', params.registrationId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `demoRegistrations/${params.registrationId}`);
  }
}

export async function registerForDemoClass(params: {
  demoClassId: string;
  courseName: string;
  studentName: string;
  whatsappNumber: string;
}): Promise<{ id: string; alreadyRegistered: boolean }> {
  const studentName = params.studentName.trim().slice(0, 120);
  const whatsappNumber = params.whatsappNumber.trim().slice(0, 24);
  const whatsappDigits = whatsappNumber.replace(/\D/g, '').slice(0, 15);

  if (studentName.length < 2) {
    throw new Error('Please enter your full name (at least 2 characters).');
  }
  if (whatsappDigits.length < 7 || whatsappDigits.length > 15) {
    throw new Error('Please enter a valid WhatsApp number (7 to 15 digits).');
  }

  const registrationId = `${params.demoClassId}_${whatsappDigits}`;
  try {
    await setDoc(doc(db, 'demoRegistrations', registrationId), {
      demoClassId: params.demoClassId,
      courseName: params.courseName.trim().slice(0, 120),
      studentName,
      whatsappNumber,
      whatsappDigits,
      createdAt: serverTimestamp(),
    });
    return { id: registrationId, alreadyRegistered: false };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const message = err instanceof Error ? err.message.toLowerCase() : '';
    if (code === 'permission-denied' || message.includes('permission')) {
      // Duplicate deterministic ID hits !exists(...) in rules on public create
      throw new Error(
        'This WhatsApp number may already be registered for this demo class, or this demo class is no longer published.'
      );
    }
    throw new Error('Unable to complete registration right now. Please try again in a moment.');
  }
}

export async function deleteDemoRegistrationDoc(registrationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'demoRegistrations', registrationId));
    try {
      await deleteDoc(doc(db, 'demoRegistrationPhotos', registrationId));
    } catch {
      // Legacy quick registrations may not have a stored photo document
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `demoRegistrations/${registrationId}`);
  }
}
