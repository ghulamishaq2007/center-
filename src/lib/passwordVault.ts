import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  type User,
} from 'firebase/auth';
import { googleProvider } from './firebase';

function isAiStudioPreviewHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    (lower.startsWith('ais-dev-') || lower.startsWith('ais-pre-')) &&
    lower.endsWith('.run.app')
  );
}

function isNetlifyHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower.endsWith('.netlify.app') || lower.endsWith('.netlify.live');
}

function resolveVaultEndpoint(path: string): string {
  // Always use same-origin relative paths on Netlify and AI Studio preview hosts
  // so a stray VITE_API_BASE_URL can never redirect requests cross-origin.
  if (
    typeof window !== 'undefined' &&
    (isNetlifyHost(window.location.hostname) || isAiStudioPreviewHost(window.location.hostname))
  ) {
    return path;
  }

  const rawBase = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!rawBase) return path;

  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return path;
    }
    if (typeof window !== 'undefined') {
      // Same origin -> prefer relative path
      if (parsed.origin === window.location.origin) {
        return path;
      }
      // Never send production API requests to a Google AI Studio preview URL
      if (isAiStudioPreviewHost(parsed.hostname)) {
        return path;
      }
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${path}`;
  } catch {
    return path;
  }
}

export function resolvePasswordResetEndpoint(): string {
  return resolveVaultEndpoint('/api/admin/students/reset-password');
}

async function parseJsonSafe<T>(response: Response): Promise<T | null> {
  const text = await response.text();
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!text.trim() || !contentType.includes('application/json')) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export interface VaultStatusResult {
  configured: boolean;
  studentIds: string[];
  unavailableReason?: string;
}

export async function fetchPasswordVaultStatus(user: User): Promise<VaultStatusResult> {
  try {
    const token = await user.getIdToken();
    const res = await fetch(resolveVaultEndpoint('/api/admin/password-vault/status'), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    const data = await parseJsonSafe<{
      configured?: boolean;
      studentIds?: string[];
      message?: string;
      error?: string;
    }>(res);
    if (!res.ok || !data) {
      return {
        configured: false,
        studentIds: [],
        unavailableReason:
          data?.error ||
          'Password vault backend is not available on this host. Set up the Node server and PASSWORD_VAULT_KEY to enable it.',
      };
    }
    return {
      configured: Boolean(data.configured),
      studentIds: Array.isArray(data.studentIds) ? data.studentIds : [],
      unavailableReason: data.configured ? undefined : data.message,
    };
  } catch {
    return {
      configured: false,
      studentIds: [],
      unavailableReason: 'Could not reach the password vault backend server.',
    };
  }
}

export interface PasswordResetBackendStatus {
  configured: boolean;
  mode?: 'service_account' | 'adc' | 'unconfigured';
  missingEnv?: string[];
  unavailableReason?: string;
}

export async function fetchPasswordResetBackendStatus(
  user: User
): Promise<PasswordResetBackendStatus> {
  try {
    const token = await user.getIdToken();
    const res = await fetch(resolvePasswordResetEndpoint(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    const data = await parseJsonSafe<{
      configured?: boolean;
      mode?: 'service_account' | 'adc' | 'unconfigured';
      missingEnv?: string[];
      message?: string;
      error?: string;
    }>(res);
    if (!res.ok || !data) {
      return {
        configured: false,
        unavailableReason:
          data?.error ||
          'Firebase Admin password management endpoint (/api/admin/students/reset-password) is not reachable on this host.',
      };
    }
    return {
      configured: Boolean(data.configured),
      mode: data.mode,
      missingEnv: Array.isArray(data.missingEnv) ? data.missingEnv : undefined,
      unavailableReason: data.configured ? undefined : data.error || data.message,
    };
  } catch {
    return {
      configured: false,
      unavailableReason: 'Could not reach the Firebase Admin password management backend.',
    };
  }
}


export async function saveInitialPasswordToVault(params: {
  user: User;
  studentId: string;
  authUid?: string;
  email?: string;
  password: string;
}): Promise<{ ok: boolean; code?: string; error?: string }> {
  try {
    const token = await params.user.getIdToken();
    const res = await fetch(resolveVaultEndpoint('/api/admin/password-vault'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({
        studentId: params.studentId,
        authUid: params.authUid,
        email: params.email,
        password: params.password,
      }),
    });
    const data = await parseJsonSafe<{ saved?: boolean; code?: string; error?: string }>(res);
    if (!res.ok || !data?.saved) {
      return {
        ok: false,
        code: data?.code,
        error:
          data?.error ||
          'Password vault is not available yet. Initial password was not saved to the vault.',
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach the password vault backend. Initial password was not saved to the vault.',
    };
  }
}

export async function revealStudentPasswordFromVault(params: {
  user: User;
  studentId: string;
  forceTokenRefresh?: boolean;
}): Promise<{ ok: true; password: string; updatedAt?: string } | { ok: false; code?: string; error: string }> {
  try {
    const token = await params.user.getIdToken(Boolean(params.forceTokenRefresh));
    const res = await fetch(resolveVaultEndpoint('/api/admin/password-vault/reveal'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({ studentId: params.studentId }),
    });
    const data = await parseJsonSafe<{
      password?: string;
      updatedAt?: string;
      code?: string;
      error?: string;
    }>(res);
    if (!res.ok || !data?.password) {
      return {
        ok: false,
        code: data?.code,
        error: data?.error || 'Password not available for this student.',
      };
    }
    return {
      ok: true,
      password: data.password,
      updatedAt: data.updatedAt,
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach the password vault backend.',
    };
  }
}

export async function clearStudentPasswordVaultEntry(params: {
  user: User;
  studentId: string;
}): Promise<void> {
  try {
    const token = await params.user.getIdToken();
    await fetch(resolveVaultEndpoint('/api/student/password-vault/clear'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({ studentId: params.studentId }),
    });
  } catch {
    // Non-blocking: student password update in Firebase Auth has already succeeded
  }
}

export function isGoogleOwnerAccount(user: User): boolean {
  return user.providerData.some((p) => p.providerId === 'google.com');
}

export async function reauthenticateOwnerWithGoogle(user: User): Promise<void> {
  await reauthenticateWithPopup(user, googleProvider);
}

export async function reauthenticateOwnerWithEmailPassword(
  user: User,
  password: string
): Promise<void> {
  if (!user.email) {
    throw new Error('No email address is linked to this owner account.');
  }
  const cred = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, cred);
}
