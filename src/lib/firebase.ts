import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import { getDownloadURL, getStorage, ref, uploadBytesResumable } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export const app: FirebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(firebaseConfig);

// Secondary app lets admin create student Auth accounts without signing themselves out
export const secondaryApp: FirebaseApp =
  getApps().find((a) => a.name === 'student-provisioning') ||
  initializeApp(firebaseConfig, 'student-provisioning');

function createFirestoreDb(targetApp: FirebaseApp, databaseId: string): Firestore {
  const settings: FirestoreSettings & { useFetchStreams?: boolean } = {
    experimentalAutoDetectLongPolling: true,
    useFetchStreams: false,
  };
  try {
    return initializeFirestore(targetApp, settings, databaseId);
  } catch {
    return getFirestore(targetApp, databaseId);
  }
}

export const db = createFirestoreDb(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const secondaryAuth = getAuth(secondaryApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export interface FirebaseUploadResult {
  url: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  fileType: 'image' | 'pdf';
  size: number;
  storagePath: string;
}

let cachedStorageAvailable: boolean | null = null;
let cachedStorageCheckedAt = 0;

/**
 * Checks whether the configured Firebase Storage bucket actually exists (not 404).
 * When Firebase Storage has not been enabled yet in Firebase Console, the bucket
 * endpoint returns HTTP 404 with Access-Control-Allow-Origin: *.
 */
export async function isFirebaseStorageAvailable(): Promise<boolean> {
  if (cachedStorageAvailable === true) return true;
  if (cachedStorageAvailable === false && Date.now() - cachedStorageCheckedAt < 30_000) {
    return false;
  }
  const bucket = firebaseConfig.storageBucket || `${firebaseConfig.projectId}.firebasestorage.app`;
  if (!bucket) {
    cachedStorageAvailable = false;
    cachedStorageCheckedAt = Date.now();
    return false;
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o`, {
      method: 'GET',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    // 404 means the Storage bucket does not exist / Storage is not enabled.
    // 200, 401, or 403 means the bucket exists and Firebase Storage is active.
    cachedStorageAvailable = res.status !== 404;
    cachedStorageCheckedAt = Date.now();
    return cachedStorageAvailable;
  } catch {
    // If probe fails due to network/CORS, assume unavailable rather than hanging
    return false;
  }
}

function normalizeAllowedUploadMime(file: File): 'image/jpeg' | 'image/png' | 'application/pdf' | null {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.toLowerCase().split('.').pop() || '';
  if (mime === 'image/jpeg' || mime === 'image/jpg' || ext === 'jpg' || ext === 'jpeg') {
    return 'image/jpeg';
  }
  if (mime === 'image/png' || ext === 'png') {
    return 'image/png';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'application/pdf';
  }
  return null;
}

function sanitizeStorageSegment(raw: string, fallback: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9._\-]/g, '_').slice(0, 100);
  return cleaned || fallback;
}

function translateStorageError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const message = err instanceof Error ? err.message : String(err || '');
  const bucket = firebaseConfig.storageBucket || `${firebaseConfig.projectId}.firebasestorage.app`;

  switch (code) {
    case 'storage/unauthenticated':
      return 'Please sign in again before uploading your file.';
    case 'storage/unauthorized':
      return 'Upload permission denied by Firebase Storage Rules. Ensure your student account is active, this assignment belongs to your batch, and storage.rules is published in Firebase Console.';
    case 'storage/bucket-not-found':
    case 'storage/project-not-found':
      return `Firebase Storage is not enabled yet for project "${firebaseConfig.projectId}" (bucket "${bucket}" not found). Open Firebase Console → Storage → Get started, then publish storage.rules.`;
    case 'storage/retry-limit-exceeded':
      return `Could not reach Firebase Storage bucket "${bucket}". If Storage has not been enabled yet in Firebase Console (project "${firebaseConfig.projectId}"), click Get started under Storage and publish storage.rules, then try again.`;
    case 'storage/quota-exceeded':
      return 'Firebase Storage quota has been exceeded. Please contact the institute administrator.';
    case 'storage/canceled':
      return 'Upload was canceled before finishing. Please try again.';
    case 'storage/invalid-argument':
      return 'The selected file could not be uploaded. Please choose a valid JPG, JPEG, PNG, or PDF file.';
    default:
      if (message.includes('404') || message.toLowerCase().includes('not found') || code === 'storage/unknown') {
        return `Firebase Storage bucket "${bucket}" is unavailable (HTTP 404). Enable Firebase Storage in Firebase Console for project "${firebaseConfig.projectId}" and publish storage.rules.`;
      }
      return message || 'Failed to upload file to Firebase Storage. Please try again.';
  }
}

export async function uploadToFirebaseStorage(params: {
  file: File;
  folder: 'assignment-submissions' | 'payment-proofs';
  studentId: string;
  recordId: string;
  maxBytes: number;
  onProgress?: (percent: number) => void;
}): Promise<FirebaseUploadResult> {
  const { file, folder, studentId, recordId, maxBytes, onProgress } = params;
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in before uploading files.');
  }
  if (!file || file.size === 0) {
    throw new Error('The selected file appears to be empty. Please choose another file.');
  }
  const mimeType = normalizeAllowedUploadMime(file);
  if (!mimeType) {
    throw new Error('Only JPG, JPEG, PNG, and PDF files are allowed.');
  }
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File size must be ${maxMb} MB or smaller.`);
  }

  // Ensure a fresh auth token is attached to Storage requests
  try {
    await user.getIdToken();
  } catch {
    throw new Error('Your login session expired. Please sign in again and retry.');
  }

  const safeStudentId = sanitizeStorageSegment(studentId, 'student');
  const safeRecordId = sanitizeStorageSegment(recordId, 'record');
  const safeOriginal = sanitizeStorageSegment(file.name, mimeType === 'application/pdf' ? 'file.pdf' : 'image.jpg');
  const storagePath = `${folder}/${safeStudentId}/${safeRecordId}/${Date.now()}_${safeOriginal}`;
  const storageRef = ref(storage, storagePath);

  onProgress?.(0);

  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, {
      contentType: mimeType,
      customMetadata: {
        authUid: user.uid,
        studentId: safeStudentId,
        recordId: safeRecordId,
      },
    });

    // Guard against prolonged retry loops when a Storage bucket is missing / unprovisioned
    const timeoutId = window.setTimeout(() => {
      try {
        task.cancel();
      } catch {
        // Ignore cancel errors
      }
      reject(
        new Error(
          `Upload timed out connecting to Firebase Storage bucket "${firebaseConfig.storageBucket}". Please confirm Firebase Storage is enabled in Firebase Console for project "${firebaseConfig.projectId}" and storage.rules is published.`
        )
      );
    }, 25000);

    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          const pct = Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          onProgress?.(pct);
        }
      },
      (err) => {
        window.clearTimeout(timeoutId);
        reject(new Error(translateStorageError(err)));
      },
      () => {
        window.clearTimeout(timeoutId);
        resolve();
      }
    );
  });

  let downloadUrl: string;
  try {
    downloadUrl = await getDownloadURL(storageRef);
  } catch (err) {
    throw new Error(translateStorageError(err));
  }
  onProgress?.(100);

  return {
    url: downloadUrl,
    name: file.name.slice(0, 180),
    mimeType,
    fileType: mimeType === 'application/pdf' ? 'pdf' : 'image',
    size: file.size,
    storagePath,
  };
}

export class UploadUnavailableHtmlError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'UploadUnavailableHtmlError';
    this.status = status;
  }
}

export function resolveUploadApiUrl(): string {
  const rawBase = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return rawBase ? `${rawBase}/api/uploads` : '/api/uploads';
}

export async function uploadFileSecurely(
  file: File,
  purpose: 'payment_proof' | 'assignment' | 'submission' | 'photo'
): Promise<{
  url: string;
  name: string;
  mimeType: string;
  fileType: 'image' | 'pdf' | 'document';
  size: number;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in before uploading files.');
  }
  if (!file || file.size === 0) {
    throw new Error('The selected file appears to be empty. Please choose another file.');
  }

  let token: string;
  try {
    token = await user.getIdToken();
  } catch {
    throw new Error('Your login session expired. Please sign in again and retry.');
  }

  const formData = new FormData();
  formData.append('purpose', purpose);
  formData.append('file', file);

  const endpoint = resolveUploadApiUrl();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      body: formData,
    });
  } catch {
    throw new Error(
      'Unable to reach the upload server. Please check your internet connection and try again.'
    );
  }

  // Safely read body as text before checking content type / parsing JSON
  // Prevents "Unexpected token '<', <!DOCTYPE ..." and "Unexpected end of JSON input"
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    throw new Error(
      `Upload failed (HTTP ${response.status}). Could not read the server response.`
    );
  }

  const trimmed = rawText.trim();
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isHtmlResponse =
    contentType.includes('text/html') ||
    trimmed.toLowerCase().startsWith('<!doctype') ||
    trimmed.toLowerCase().startsWith('<html');

  if (isHtmlResponse) {
    throw new UploadUnavailableHtmlError(
      `The upload endpoint (${endpoint}) returned an HTML page instead of JSON (HTTP ${response.status}). This typically happens on static hosting (such as Netlify) where the Node upload server is not running.`,
      response.status
    );
  }

  let payload: {
    url?: string;
    name?: string;
    mimeType?: string;
    fileType?: 'image' | 'pdf' | 'document';
    size?: number;
    error?: string;
  } | null = null;

  if (trimmed && contentType.includes('application/json')) {
    try {
      payload = JSON.parse(trimmed) as {
        url?: string;
        name?: string;
        mimeType?: string;
        fileType?: 'image' | 'pdf' | 'document';
        size?: number;
        error?: string;
      };
    } catch {
      payload = null;
    }
  } else if (trimmed && trimmed.startsWith('{')) {
    try {
      payload = JSON.parse(trimmed) as {
        url?: string;
        name?: string;
        mimeType?: string;
        fileType?: 'image' | 'pdf' | 'document';
        size?: number;
        error?: string;
      };
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (payload?.error) {
      throw new Error(payload.error);
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('Your session is not authorized to upload files. Please sign in again.');
    }
    if (response.status === 405) {
      throw new Error('The upload server rejected the request method (HTTP 405). Please contact the institute admin.');
    }
    if (response.status === 404) {
      throw new Error(
        'The file upload service is currently unavailable (HTTP 404). Please refresh or contact the institute admin.'
      );
    }
    if (response.status === 413) {
      throw new Error(
        'The file is too large to upload. Please compress or choose a smaller JPG, PNG, or PDF file (max 8 MB).'
      );
    }
    if (response.status >= 500) {
      throw new Error(
        `The upload server encountered an error (HTTP ${response.status}). Please try again in a moment.`
      );
    }
    throw new Error(
      trimmed
        ? `File upload failed (HTTP ${response.status}). Please try again.`
        : `File upload failed with an empty server response (HTTP ${response.status}).`
    );
  }

  if (!payload) {
    throw new Error(
      'The upload server returned an invalid or non-JSON response. Your assignment was not submitted—please try again.'
    );
  }
  if (!payload.url || typeof payload.url !== 'string') {
    throw new Error(payload.error || 'Upload completed without a valid file link. Please try again.');
  }

  const resolvedMime = payload.mimeType || file.type || 'application/octet-stream';
  const resolvedType: 'image' | 'pdf' | 'document' =
    payload.fileType ||
    (resolvedMime.startsWith('image/')
      ? 'image'
      : resolvedMime === 'application/pdf'
      ? 'pdf'
      : 'document');

  const resolvedUrl =
    payload.url.startsWith('/api/uploads/') && import.meta.env.VITE_API_BASE_URL
      ? `${String(import.meta.env.VITE_API_BASE_URL).trim().replace(/\/+$/, '')}${payload.url}`
      : payload.url;

  return {
    url: resolvedUrl,
    name: payload.name || file.name,
    mimeType: resolvedMime,
    fileType: resolvedType,
    size: payload.size || file.size,
  };
}
