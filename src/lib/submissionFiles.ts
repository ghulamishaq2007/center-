import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import {
  ADMISSION_PHOTO_SCHEME,
  ASSIGNMENT_FILE_SCHEME,
  COURSE_IMAGE_SCHEME,
  DEMO_IMAGE_SCHEME,
  DEMO_REG_PHOTO_SCHEME,
  PAYMENT_FILE_SCHEME,
  STUDENT_PHOTO_SCHEME,
  SUBMISSION_FILE_SCHEME,
  getAdmissionPhotoId,
  getAssignmentFileId,
  getCourseImageId,
  getDemoImageId,
  getDemoRegPhotoId,
  getPaymentFileId,
  getStudentPhotoId,
  getSubmissionFileId,
} from './utils';

const MAX_DATA_URL_LENGTH = 860_000; // Comfortably below Firestore's 1 MiB document cap

const blobUrlCache = new Map<string, string>();

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('The selected image could not be decoded. Please upload a valid JPG or PNG screenshot.'));
    };
    img.src = objectUrl;
  });
}

async function prepareImageDataUrl(file: File): Promise<{ dataUrl: string; mimeType: 'image/jpeg' | 'image/png' }> {
  const normalizedType = file.type.toLowerCase() === 'image/png' ? 'image/png' : 'image/jpeg';
  // Use original file untouched when already small enough
  if (file.size <= 550_000) {
    const raw = await readFileAsDataUrl(file);
    const normalized = raw.startsWith('data:image/jpg;base64,')
      ? `data:image/jpeg;base64,${raw.slice('data:image/jpg;base64,'.length)}`
      : raw;
    if (
      normalized.length <= MAX_DATA_URL_LENGTH &&
      (normalized.startsWith('data:image/png;base64,') ||
        normalized.startsWith('data:image/jpeg;base64,'))
    ) {
      return {
        dataUrl: normalized,
        mimeType: normalized.startsWith('data:image/png;base64,') ? 'image/png' : 'image/jpeg',
      };
    }
  }

  const img = await loadImageFromFile(file);
  const maxDimensions = [1600, 1280, 1024, 800];
  const qualities = [0.82, 0.72, 0.62, 0.5];

  for (const maxDim of maxDimensions) {
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not process the screenshot image in this browser.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const quality of qualities) {
      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (candidate.length <= MAX_DATA_URL_LENGTH) {
        return { dataUrl: candidate, mimeType: 'image/jpeg' };
      }
    }
  }

  throw new Error(
    `This ${normalizedType === 'image/png' ? 'PNG' : 'JPEG'} screenshot is still too large to save on static hosting. Please crop or resize it and try again.`
  );
}

export async function uploadSubmissionFileToFirestore(params: {
  submissionId: string;
  assignmentId: string;
  studentId: string;
  authUid: string;
  courseId: string;
  batchId: string;
  file: File;
  existingFileExists?: boolean;
}): Promise<{
  url: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  fileType: 'image' | 'pdf';
  size: number;
}> {
  const {
    submissionId,
    assignmentId,
    studentId,
    authUid,
    courseId,
    batchId,
    file,
    existingFileExists = false,
  } = params;
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isPdf = ext === 'pdf' || typeLower === 'application/pdf';
  const isImg =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);

  if (!isPdf && !isImg) {
    throw new Error('Only JPG, JPEG, PNG, and PDF files are allowed.');
  }

  let dataUrl = '';
  let mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  let fileType: 'image' | 'pdf';

  if (isPdf) {
    if (file.size > 620_000) {
      throw new Error(
        'PDF uploads on static hosting are limited to 600 KB. Please upload a smaller PDF or a JPG/PNG screenshot.'
      );
    }
    const raw = await readFileAsDataUrl(file);
    const normalized = raw.startsWith('data:application/pdf;base64,')
      ? raw
      : `data:application/pdf;base64,${raw.split(',')[1] || ''}`;
    if (normalized.length > MAX_DATA_URL_LENGTH || !normalized.includes(';base64,')) {
      throw new Error(
        'PDF uploads on static hosting are limited to 600 KB. Please compress the PDF or upload a screenshot.'
      );
    }
    dataUrl = normalized;
    mimeType = 'application/pdf';
    fileType = 'pdf';
  } else {
    const prepared = await prepareImageDataUrl(file);
    dataUrl = prepared.dataUrl;
    mimeType = prepared.mimeType;
    fileType = 'image';
  }

  const cleanName = file.name.replace(/[^a-zA-Z0-9._\- ]/g, '_').slice(0, 140) || 'submission';
  const fileDocRef = doc(db, 'submissionFiles', submissionId);
  const createPayload = {
    assignmentId,
    studentId,
    authUid,
    courseId,
    batchId,
    fileName: cleanName,
    mimeType,
    fileType,
    size: file.size,
    dataUrl,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Never call getDoc() before creating — reading a non-existent doc with owner-only
  // Firestore rules fails with permission-denied.
  if (existingFileExists) {
    try {
      await updateDoc(fileDocRef, {
        fileName: cleanName,
        mimeType,
        fileType,
        size: file.size,
        dataUrl,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'not-found') {
        await setDoc(fileDocRef, createPayload);
      } else {
        throw err;
      }
    }
  } else {
    await setDoc(fileDocRef, createPayload);
  }

  // Refresh cached blob URL so preview/download works instantly right after upload
  const cached = blobUrlCache.get(submissionId);
  if (cached) {
    URL.revokeObjectURL(cached);
  }
  blobUrlCache.set(submissionId, URL.createObjectURL(dataUrlToBlob(dataUrl)));

  return {
    url: `${SUBMISSION_FILE_SCHEME}${submissionId}`,
    name: cleanName,
    mimeType,
    fileType,
    size: file.size,
  };
}

export async function uploadPaymentProofToFirestore(params: {
  paymentId: string;
  studentId: string;
  authUid: string;
  file: File;
}): Promise<{
  url: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  fileType: 'image' | 'pdf';
  size: number;
}> {
  const { paymentId, studentId, authUid, file } = params;
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isPdf = ext === 'pdf' || typeLower === 'application/pdf';
  const isImg =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);

  if (!isPdf && !isImg) {
    throw new Error('Only JPG, JPEG, PNG, and PDF files are allowed for payment proof.');
  }

  let dataUrl = '';
  let mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  let fileType: 'image' | 'pdf';

  if (isPdf) {
    if (file.size > 620_000) {
      throw new Error(
        'PDF payment receipts are limited to 600 KB until Firebase Storage is enabled. Please upload a JPG/PNG screenshot or a smaller PDF.'
      );
    }
    const raw = await readFileAsDataUrl(file);
    const normalized = raw.startsWith('data:application/pdf;base64,')
      ? raw
      : `data:application/pdf;base64,${raw.split(',')[1] || ''}`;
    if (normalized.length > MAX_DATA_URL_LENGTH || !normalized.includes(';base64,')) {
      throw new Error(
        'PDF payment receipts are limited to 600 KB until Firebase Storage is enabled. Please upload a JPG/PNG screenshot or a smaller PDF.'
      );
    }
    dataUrl = normalized;
    mimeType = 'application/pdf';
    fileType = 'pdf';
  } else {
    const prepared = await prepareImageDataUrl(file);
    dataUrl = prepared.dataUrl;
    mimeType = prepared.mimeType;
    fileType = 'image';
  }

  const cleanName = file.name.replace(/[^a-zA-Z0-9._\- ]/g, '_').slice(0, 140) || 'payment_proof';
  await setDoc(doc(db, 'paymentProofFiles', paymentId), {
    paymentId,
    studentId,
    authUid,
    fileName: cleanName,
    mimeType,
    fileType,
    size: file.size,
    dataUrl,
    createdAt: serverTimestamp(),
  });

  const cacheKey = `payment:${paymentId}`;
  const cached = blobUrlCache.get(cacheKey);
  if (cached) {
    URL.revokeObjectURL(cached);
  }
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));

  return {
    url: `${PAYMENT_FILE_SCHEME}${paymentId}`,
    name: cleanName,
    mimeType,
    fileType,
    size: file.size,
  };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);base64/);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(b64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function prepareAdmissionPhotoPayload(file: File): Promise<{
  mimeType: 'image/jpeg' | 'image/png';
  size: number;
  dataUrl: string;
}> {
  if (!file || file.size === 0) {
    throw new Error('Please select a valid student picture.');
  }
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isAllowed =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);
  if (!isAllowed) {
    throw new Error('Only JPG, JPEG, and PNG images are allowed for Student Picture.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Student Picture must be 5 MB or smaller.');
  }
  const prepared = await prepareImageDataUrl(file);
  return {
    mimeType: prepared.mimeType,
    size: file.size,
    dataUrl: prepared.dataUrl,
  };
}

export function cacheAdmissionPhotoBlobUrl(admissionId: string, dataUrl: string): void {
  const cacheKey = `admission:${admissionId}`;
  const prev = blobUrlCache.get(cacheKey);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));
}

export async function prepareStudentPhotoPayload(file: File): Promise<{
  mimeType: 'image/jpeg' | 'image/png';
  size: number;
  dataUrl: string;
}> {
  if (!file || file.size === 0) {
    throw new Error('Please select a valid student photo.');
  }
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isAllowed =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);
  if (!isAllowed) {
    throw new Error('Only JPG, JPEG, and PNG images are allowed for Student Photo.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Student Photo must be 5 MB or smaller.');
  }
  const prepared = await prepareImageDataUrl(file);
  return {
    mimeType: prepared.mimeType,
    size: file.size,
    dataUrl: prepared.dataUrl,
  };
}

export function cacheStudentPhotoBlobUrl(studentId: string, dataUrl: string): void {
  const cacheKey = `student:${studentId}`;
  const prev = blobUrlCache.get(cacheKey);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));
}

export async function prepareDemoImagePayload(file: File): Promise<{
  mimeType: 'image/jpeg' | 'image/png';
  size: number;
  dataUrl: string;
}> {
  if (!file || file.size === 0) {
    throw new Error('Please select a valid course image.');
  }
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isAllowed =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);
  if (!isAllowed) {
    throw new Error('Only JPG, JPEG, and PNG images are allowed for Course Image.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Course Image must be 5 MB or smaller.');
  }
  const prepared = await prepareImageDataUrl(file);
  return {
    mimeType: prepared.mimeType,
    size: file.size,
    dataUrl: prepared.dataUrl,
  };
}

export function cacheDemoImageBlobUrl(demoClassId: string, dataUrl: string): void {
  const cacheKey = `demo:${demoClassId}`;
  const prev = blobUrlCache.get(cacheKey);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));
}

export function cacheDemoRegPhotoBlobUrl(registrationId: string, dataUrl: string): void {
  const cacheKey = `demoReg:${registrationId}`;
  const prev = blobUrlCache.get(cacheKey);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));
}

export async function prepareCourseImagePayload(file: File): Promise<{
  mimeType: 'image/jpeg' | 'image/png';
  size: number;
  dataUrl: string;
}> {
  if (!file || file.size === 0) {
    throw new Error('Please select a valid course image.');
  }
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isAllowed =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);
  if (!isAllowed) {
    throw new Error('Only JPG, JPEG, and PNG images are allowed for Course Image.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Course Image must be 5 MB or smaller.');
  }
  const prepared = await prepareImageDataUrl(file);
  return {
    mimeType: prepared.mimeType,
    size: file.size,
    dataUrl: prepared.dataUrl,
  };
}

export function cacheCourseImageBlobUrl(courseId: string, dataUrl: string): void {
  const cacheKey = `course:${courseId}`;
  const prev = blobUrlCache.get(cacheKey);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));
}

export async function prepareAssignmentFilePayload(file: File): Promise<{
  name: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  fileType: 'image' | 'pdf';
  size: number;
  dataUrl: string;
}> {
  if (!file || file.size === 0) {
    throw new Error('Please select a valid assignment attachment.');
  }
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const isPdf = ext === 'pdf' || typeLower === 'application/pdf';
  const isImg =
    ['jpg', 'jpeg', 'png'].includes(ext) ||
    ['image/jpeg', 'image/jpg', 'image/png'].includes(typeLower);

  if (!isPdf && !isImg) {
    throw new Error(
      'On static hosting, assignment attachments support JPG, JPEG, PNG images and PDF files (up to 600 KB). Please convert DOC/DOCX files to PDF before uploading.'
    );
  }

  let dataUrl = '';
  let mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  let fileType: 'image' | 'pdf';

  if (isPdf) {
    if (file.size > 620_000) {
      throw new Error(
        'PDF assignment attachments on static hosting are limited to 600 KB. Please compress the PDF or upload a JPG/PNG image.'
      );
    }
    const raw = await readFileAsDataUrl(file);
    const normalized = raw.startsWith('data:application/pdf;base64,')
      ? raw
      : `data:application/pdf;base64,${raw.split(',')[1] || ''}`;
    if (normalized.length > MAX_DATA_URL_LENGTH || !normalized.includes(';base64,')) {
      throw new Error(
        'PDF assignment attachments on static hosting are limited to 600 KB. Please compress the PDF or upload a JPG/PNG image.'
      );
    }
    dataUrl = normalized;
    mimeType = 'application/pdf';
    fileType = 'pdf';
  } else {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('Assignment image attachment must be 5 MB or smaller.');
    }
    const prepared = await prepareImageDataUrl(file);
    dataUrl = prepared.dataUrl;
    mimeType = prepared.mimeType;
    fileType = 'image';
  }

  const cleanName = file.name.replace(/[^a-zA-Z0-9._\- ]/g, '_').slice(0, 140) || 'assignment_file';
  return {
    name: cleanName,
    mimeType,
    fileType,
    size: file.size,
    dataUrl,
  };
}

export function cacheAssignmentFileBlobUrl(assignmentId: string, dataUrl: string): void {
  const cacheKey = `assignment:${assignmentId}`;
  const prev = blobUrlCache.get(cacheKey);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(cacheKey, URL.createObjectURL(dataUrlToBlob(dataUrl)));
}

export async function resolveSubmissionBlobUrl(fileUrl: string): Promise<string> {
  const isPayment = fileUrl.startsWith(PAYMENT_FILE_SCHEME);
  const isSubmission = fileUrl.startsWith(SUBMISSION_FILE_SCHEME);
  const isAdmissionPhoto = fileUrl.startsWith(ADMISSION_PHOTO_SCHEME);
  const isStudentPhoto = fileUrl.startsWith(STUDENT_PHOTO_SCHEME);
  const isDemoRegPhoto = fileUrl.startsWith(DEMO_REG_PHOTO_SCHEME);
  const isDemoImage = fileUrl.startsWith(DEMO_IMAGE_SCHEME);
  const isCourseImage = fileUrl.startsWith(COURSE_IMAGE_SCHEME);
  const isAssignmentFile = fileUrl.startsWith(ASSIGNMENT_FILE_SCHEME);
  if (
    !isPayment &&
    !isSubmission &&
    !isAdmissionPhoto &&
    !isStudentPhoto &&
    !isDemoRegPhoto &&
    !isDemoImage &&
    !isCourseImage &&
    !isAssignmentFile
  ) {
    return fileUrl;
  }

  const docId = isPayment
    ? getPaymentFileId(fileUrl)
    : isAdmissionPhoto
    ? getAdmissionPhotoId(fileUrl)
    : isStudentPhoto
    ? getStudentPhotoId(fileUrl)
    : isDemoRegPhoto
    ? getDemoRegPhotoId(fileUrl)
    : isDemoImage
    ? getDemoImageId(fileUrl)
    : isCourseImage
    ? getCourseImageId(fileUrl)
    : isAssignmentFile
    ? getAssignmentFileId(fileUrl)
    : getSubmissionFileId(fileUrl);
  if (!docId) {
    throw new Error('Invalid stored file reference.');
  }
  const cacheKey = isPayment
    ? `payment:${docId}`
    : isAdmissionPhoto
    ? `admission:${docId}`
    : isStudentPhoto
    ? `student:${docId}`
    : isDemoRegPhoto
    ? `demoReg:${docId}`
    : isDemoImage
    ? `demo:${docId}`
    : isCourseImage
    ? `course:${docId}`
    : isAssignmentFile
    ? `assignment:${docId}`
    : docId;
  const existing = blobUrlCache.get(cacheKey);
  if (existing) return existing;

  const collectionName = isPayment
    ? 'paymentProofFiles'
    : isAdmissionPhoto
    ? 'admissionPhotos'
    : isStudentPhoto
    ? 'studentPhotos'
    : isDemoRegPhoto
    ? 'demoRegistrationPhotos'
    : isDemoImage
    ? 'demoClassImages'
    : isCourseImage
    ? 'courseImages'
    : isAssignmentFile
    ? 'assignmentFiles'
    : 'submissionFiles';
  let snap;
  try {
    snap = await getDoc(doc(db, collectionName, docId));
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : '';
    if (code === 'permission-denied' || msg.toLowerCase().includes('permission')) {
      throw new Error(
        isPayment
          ? 'Permission denied while accessing this payment screenshot. Verify your account has permission to view payment proofs.'
          : isAdmissionPhoto || isStudentPhoto || isDemoRegPhoto
          ? 'Permission denied while accessing this student picture.'
          : isDemoImage
          ? 'Unable to display this demo class image.'
          : isCourseImage
          ? 'Unable to display this course image.'
          : isAssignmentFile
          ? 'Permission denied while accessing this assignment attachment.'
          : 'Permission denied while accessing this submission file.'
      );
    }
    throw new Error(
      isPayment
        ? 'Unable to load the payment screenshot from the database. Please try again.'
        : isAdmissionPhoto || isStudentPhoto || isDemoRegPhoto
        ? 'Unable to load the student picture from the database. Please try again.'
        : isDemoImage
        ? 'Unable to load the demo class image from the database.'
        : isCourseImage
        ? 'Unable to load the course image from the database.'
        : isAssignmentFile
        ? 'Unable to load the assignment attachment from the database. Please try again.'
        : 'Unable to load the submission file from the database. Please try again.'
    );
  }
  if (!snap.exists()) {
    throw new Error(
      isPayment
        ? 'Payment screenshot file is missing from the database for this record.'
        : isAdmissionPhoto || isStudentPhoto || isDemoRegPhoto
        ? 'Student picture could not be found in the database.'
        : isDemoImage
        ? 'Demo class image could not be found.'
        : isCourseImage
        ? 'Course image could not be found.'
        : isAssignmentFile
        ? 'Assignment attachment file is missing from the database for this record.'
        : 'Submission file is missing from the database for this record.'
    );
  }
  const data = snap.data() as { dataUrl?: string };
  if (!data.dataUrl || !data.dataUrl.startsWith('data:')) {
    throw new Error('Stored file data is invalid or corrupted.');
  }
  const blob = dataUrlToBlob(data.dataUrl);
  const blobUrl = URL.createObjectURL(blob);
  blobUrlCache.set(cacheKey, blobUrl);
  return blobUrl;
}
