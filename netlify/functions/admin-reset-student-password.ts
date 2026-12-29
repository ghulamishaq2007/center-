import type { Config, Context } from '@netlify/functions';
import crypto from 'node:crypto';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const STUDENT_ID_RE = /^[a-zA-Z0-9_\-]{3,32}$/;
const DEFAULT_OWNER_EMAIL = 'g.ishaq2007@gmail.com';
const DEFAULT_DATABASE_ID = 'ai-studio-256e093d-b19f-4aed-93a2-c424213bd7ba';
const ADMIN_APP_NAME = 'leh-netlify-admin';

function cleanEnvValue(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizePrivateKey(raw: string | undefined): string {
  return cleanEnvValue(raw).replace(/\\n/g, '\n');
}

function getMissingEnvVars(): string[] {
  const missing: string[] = [];
  if (!cleanEnvValue(process.env.FIREBASE_PROJECT_ID)) missing.push('FIREBASE_PROJECT_ID');
  if (!cleanEnvValue(process.env.FIREBASE_CLIENT_EMAIL)) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY)) missing.push('FIREBASE_PRIVATE_KEY');
  return missing;
}

function getAdminApp(): App {
  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const projectId = cleanEnvValue(process.env.FIREBASE_PROJECT_ID);
  const clientEmail = cleanEnvValue(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(`MISSING_ENV:${getMissingEnvVars().join(',')}`);
  }

  return initializeApp(
    {
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    },
    ADMIN_APP_NAME
  );
}

function getOwnerEmail(): string {
  return (cleanEnvValue(process.env.OWNER_ADMIN_EMAIL) || DEFAULT_OWNER_EMAIL).toLowerCase();
}

function getDatabaseId(): string {
  return cleanEnvValue(process.env.FIREBASE_DATABASE_ID) || DEFAULT_DATABASE_ID;
}

function corsHeaders(req: Request): Record<string, string> {
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const origin = (req.headers.get('origin') || '').replace(/\/+$/, '');
  const base: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && allowedOrigins.includes(origin)) {
    base['Access-Control-Allow-Origin'] = origin;
    base['Vary'] = 'Origin';
    base['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    base['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, Accept';
  }
  return base;
}

function jsonResponse(req: Request, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(req),
  });
}

function formatAdminError(err: unknown): { status: number; message: string; code: string } {
  const anyErr = err as { code?: string | number; message?: string };
  const rawCode = String(anyErr?.code || '');
  const msg = String(anyErr?.message || '');

  if (msg.startsWith('MISSING_ENV:')) {
    const vars = msg.slice('MISSING_ENV:'.length);
    return {
      status: 503,
      code: 'ADMIN_NOT_CONFIGURED',
      message: `Firebase Admin SDK is missing server environment variable(s): ${vars}. Configure them in Netlify Site Configuration → Environment Variables and redeploy.`,
    };
  }
  if (msg.includes('Failed to parse private key') || msg.includes('Invalid PEM')) {
    return {
      status: 503,
      code: 'INVALID_PRIVATE_KEY',
      message:
        'FIREBASE_PRIVATE_KEY could not be parsed as a valid PEM private key. Ensure the full key (including BEGIN/END lines and \\n line breaks) is set in Netlify Environment Variables.',
    };
  }
  if (
    rawCode === '7' ||
    rawCode === 'auth/insufficient-permission' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('insufficient-permission')
  ) {
    return {
      status: 503,
      code: 'IAM_PERMISSION_DENIED',
      message:
        'Firebase Admin service account does not have required permissions. Grant roles/firebaseauth.admin and roles/datastore.user in Google Cloud IAM.',
    };
  }
  if (rawCode === 'auth/user-not-found') {
    return {
      status: 404,
      code: 'AUTH_USER_NOT_FOUND',
      message: 'No matching Firebase Authentication account was found for this student.',
    };
  }
  if (rawCode === 'auth/invalid-password' || rawCode === 'auth/weak-password') {
    return {
      status: 400,
      code: 'INVALID_PASSWORD',
      message: 'The password does not meet Firebase Authentication security requirements.',
    };
  }
  return {
    status: 500,
    code: 'SERVER_ERROR',
    message: 'Could not update the student password due to a server error. Please check Netlify function logs.',
  };
}

async function verifyOwnerCaller(req: Request) {
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false as const, status: 401, error: 'Authentication required. Please sign in as the Owner/Super Admin.' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false as const, status: 401, error: 'Missing authentication token.' };
  }

  const app = getAdminApp();
  const decoded = await getAuth(app).verifyIdToken(token);
  const callerEmail = (decoded.email || '').trim().toLowerCase();
  const ownerEmail = getOwnerEmail();

  if (decoded.email_verified !== true || !callerEmail || callerEmail !== ownerEmail) {
    return {
      ok: false as const,
      status: 403,
      error: 'Forbidden: Only the verified Owner/Super Admin can manage student passwords.',
    };
  }

  return { ok: true as const, app, decoded, callerEmail };
}

export default async (req: Request, _context: Context): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(req, 405, {
      error: 'Method not allowed. Use GET (status) or POST (update password).',
    });
  }

  // Check required Netlify environment variables BEFORE initializing Admin SDK
  const missing = getMissingEnvVars();
  if (missing.length > 0) {
    if (req.method === 'GET') {
      return jsonResponse(req, 200, {
        configured: false,
        mode: 'unconfigured',
        missingEnv: missing,
        message: `Missing Netlify server environment variable(s): ${missing.join(', ')}.`,
      });
    }
    return jsonResponse(req, 503, {
      code: 'ADMIN_NOT_CONFIGURED',
      error: `Firebase Admin SDK is missing server environment variable(s): ${missing.join(', ')}. Configure them in Netlify Environment Variables and redeploy.`,
    });
  }

  let authResult: Awaited<ReturnType<typeof verifyOwnerCaller>>;
  try {
    authResult = await verifyOwnerCaller(req);
  } catch (err) {
    const anyErr = err as { code?: string };
    if (anyErr?.code?.startsWith?.('auth/')) {
      return jsonResponse(req, 401, { error: 'Invalid or expired authentication session. Please sign in again.' });
    }
    console.error('Admin SDK init/auth error:', err);
    const formatted = formatAdminError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }

  if (!authResult.ok) {
    return jsonResponse(req, authResult.status, { error: authResult.error });
  }

  const { app, decoded, callerEmail } = authResult;

  // Owner-only backend readiness check
  if (req.method === 'GET') {
    try {
      const db = getFirestore(app, getDatabaseId());
      // Lightweight single-doc metadata check confirming IAM datastore access
      await db.collection('publicInfo').doc('institute').get();
      return jsonResponse(req, 200, {
        configured: true,
        mode: 'service_account',
      });
    } catch (err) {
      console.error('Admin SDK status check error:', err);
      const formatted = formatAdminError(err);
      return jsonResponse(req, 200, {
        configured: false,
        mode: 'service_account',
        error: formatted.message,
      });
    }
  }

  // POST: Update student Firebase Authentication password by verified Firestore UID
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(req, 400, { error: 'Invalid JSON request payload.' });
  }

  const rawStudentId = typeof body.studentId === 'string' ? body.studentId.trim() : '';
  const requestedAuthUid = typeof body.authUid === 'string' ? body.authUid.trim() : '';
  const rawPassword =
    typeof body.customPassword === 'string'
      ? body.customPassword
      : typeof body.newPassword === 'string'
      ? body.newPassword
      : '';
  const trimmedPassword = rawPassword.trim();

  if (!STUDENT_ID_RE.test(rawStudentId)) {
    return jsonResponse(req, 400, { error: 'Invalid Student ID.' });
  }
  if (trimmedPassword.length < 8 || trimmedPassword.length > 128) {
    return jsonResponse(req, 400, { error: 'New password must be between 8 and 128 characters.' });
  }
  if (!/[A-Za-z]/.test(trimmedPassword) || !/\d/.test(trimmedPassword)) {
    return jsonResponse(req, 400, {
      error: 'For better security, include both letters and numbers in the new password.',
    });
  }

  try {
    const adminAuth = getAuth(app);
    const db = getFirestore(app, getDatabaseId());

    // Look up student strictly in Firestore (never trust a client-supplied UID alone)
    let studentDoc = await db.collection('students').doc(rawStudentId).get();
    if (!studentDoc.exists) {
      const qSnap = await db
        .collection('students')
        .where('studentId', '==', rawStudentId)
        .limit(1)
        .get();
      if (!qSnap.empty) {
        studentDoc = qSnap.docs[0];
      }
    }

    if (!studentDoc.exists) {
      return jsonResponse(req, 404, { error: `Student record "${rawStudentId}" was not found.` });
    }

    const studentData = studentDoc.data() || {};
    let targetUid = typeof studentData.authUid === 'string' ? studentData.authUid.trim() : '';
    const studentEmail = (
      typeof studentData.loginEmail === 'string' && studentData.loginEmail.trim()
        ? studentData.loginEmail
        : typeof studentData.email === 'string'
        ? studentData.email
        : ''
    )
      .trim()
      .toLowerCase();

    if (requestedAuthUid && targetUid && requestedAuthUid !== targetUid) {
      return jsonResponse(req, 400, {
        error: 'Student Firebase UID mismatch. Please refresh the student list and try again.',
      });
    }

    if (!targetUid && studentEmail) {
      const lookedUp = await adminAuth.getUserByEmail(studentEmail);
      targetUid = lookedUp.uid;
    }

    if (!targetUid) {
      return jsonResponse(req, 400, {
        error: 'This student does not have a linked Firebase Authentication account UID.',
      });
    }

    // Protect Owner/Super Admin and Staff accounts from being overwritten here
    if (targetUid === decoded.uid) {
      return jsonResponse(req, 403, {
        error: 'Cannot change the Owner/Super Admin password through student password management.',
      });
    }

    const targetUser = await adminAuth.getUser(targetUid);
    const targetEmail = (targetUser.email || '').trim().toLowerCase();
    if (targetEmail && targetEmail === getOwnerEmail()) {
      return jsonResponse(req, 403, {
        error: 'Cannot change the Owner/Super Admin password through student password management.',
      });
    }

    if (targetEmail) {
      const staffSnap = await db
        .collection('staff')
        .where('email', '==', targetEmail)
        .limit(1)
        .get();
      if (!staffSnap.empty) {
        return jsonResponse(req, 403, {
          error: 'Cannot change a staff member password through student password management.',
        });
      }
    }

    // Update the actual student password in Firebase Authentication and revoke old refresh tokens
    await adminAuth.updateUser(targetUid, { password: trimmedPassword });
    await adminAuth.revokeRefreshTokens(targetUid);

    const studentFullName =
      typeof studentData.fullName === 'string' && studentData.fullName.trim()
        ? studentData.fullName.trim().slice(0, 120)
        : rawStudentId;
    const actorName =
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim().slice(0, 120)
        : callerEmail;

    // Update metadata and record audit log WITHOUT ever storing the password
    const batch = db.batch();
    batch.update(studentDoc.ref, {
      authUid: targetUid,
      mustChangePassword: false,
      passwordResetAt: FieldValue.serverTimestamp(),
      passwordResetBy: decoded.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const logId = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    batch.set(db.collection('staffAuditLogs').doc(logId), {
      actorUid: decoded.uid,
      actorEmail: callerEmail.slice(0, 160),
      actorName,
      actorRole: 'owner',
      action: 'student_password_changed',
      targetType: 'students',
      targetId: rawStudentId,
      details: `Updated Firebase Auth password for ${studentFullName} (${rawStudentId}) by ${actorName}.`,
      createdAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();

    return jsonResponse(req, 200, {
      updated: true,
      studentId: rawStudentId,
      studentName: studentFullName,
      authUid: targetUid,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    // Never log passwords or private keys
    console.error('Student password update failed:', (err as { code?: string })?.code || 'unknown_error');
    const formatted = formatAdminError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }
};

export const config: Config = {
  path: '/api/admin/students/reset-password',
};
