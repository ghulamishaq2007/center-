import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { SUBMISSION_FILE_SCHEME, getSubmissionFileId } from './utils';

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

export async function resolveSubmissionBlobUrl(fileUrl: string): Promise<string> {
  if (!fileUrl.startsWith(SUBMISSION_FILE_SCHEME)) return fileUrl;
  const subId = getSubmissionFileId(fileUrl);
  if (!subId) {
    throw new Error('Invalid submission file reference.');
  }
  const existing = blobUrlCache.get(subId);
  if (existing) return existing;

  const snap = await getDoc(doc(db, 'submissionFiles', subId));
  if (!snap.exists()) {
    throw new Error('Submission file could not be found.');
  }
  const data = snap.data() as { dataUrl?: string };
  if (!data.dataUrl || !data.dataUrl.startsWith('data:')) {
    throw new Error('Submission file data is invalid.');
  }
  const blob = dataUrlToBlob(data.dataUrl);
  const blobUrl = URL.createObjectURL(blob);
  blobUrlCache.set(subId, blobUrl);
  return blobUrl;
}
