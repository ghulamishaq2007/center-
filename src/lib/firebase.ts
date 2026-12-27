import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const app: FirebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(firebaseConfig);

// Secondary app lets admin create student Auth accounts without signing themselves out
export const secondaryApp: FirebaseApp =
  getApps().find((a) => a.name === 'student-provisioning') ||
  initializeApp(firebaseConfig, 'student-provisioning');

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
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
