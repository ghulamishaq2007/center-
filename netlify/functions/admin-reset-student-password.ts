import type { Context } from '@netlify/functions';
import crypto from 'node:crypto';
import type { App } from 'firebase-admin/app';

const STUDENT_ID_RE = /^[a-zA-Z0-9_\-]{3,32}$/;
const DEFAULT_OWNER_EMAIL = 'g.ishaq2007@gmail.com';
const DEFAULT_DATABASE_ID = 'ai-studio-256e093d-b19f-4aed-93a2-c424213bd7ba';
const ADMIN_APP_NAME = 'leh-netlify-admin';

interface AdminSdkModules {
  app: typeof import('firebase-admin/app');
  auth: typeof import('firebase-admin/auth');
  firestore: typeof import('firebase-admin/firestore');
}

let cachedModules: AdminSdkModules | null = null;

async function loadAdminSdk(): Promise<AdminSdkModules> {
  if (cachedModules) return cachedModules;
  const [app, auth, firestore] = await Promise.all([
    import('firebase-admin/app'),
    import('firebase-admin/auth'),
    import('firebase-admin/firestore'),
  ]);
  cachedModules = { app, auth, firestore };
  return cachedModules;
}

function getServerEnv(name: string): string | undefined {
  if (typeof process !== 'undefined' && process.env) {
    const value = process.env[name];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  try {
    const netlifyEnv = (
      globalThis as {
        Netlify?: {
          env?: {
            get?: (key: string) => string | undefined;
          };
        };
      }
    ).Netlify?.env;
    if (netlifyEnv && typeof netlifyEnv.get === 'function') {
      const value = netlifyEnv.get(name);
      if (typeof value === 'string' && value.length > 0) {
        return value;
      }
    }
  } catch {
    // Ignore if Netlify.env is unavailable
  }
  return undefined;
}

function getEnvRuntimeAvailability(): { hasNetlifyEnv: boolean; hasProcessEnv: boolean } {
  let hasNetlifyEnv = false;
  try {
    const netlifyEnv = (
      globalThis as { Netlify?: { env?: { get?: unknown } } }
    ).Netlify?.env;
    hasNetlifyEnv = Boolean(netlifyEnv && typeof netlifyEnv.get === 'function');
  } catch {
    hasNetlifyEnv = false;
  }
  const hasProcessEnv = typeof process !== 'undefined' && Boolean(process.env);
  return { hasNetlifyEnv, hasProcessEnv };
}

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
  return cleanEnvValue(raw)
    .replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

function getMissingEnvVars(): string[] {
  const missing: string[] = [];
  if (!cleanEnvValue(getServerEnv('FIREBASE_PROJECT_ID'))) missing.push('FIREBASE_PROJECT_ID');
  if (!cleanEnvValue(getServerEnv('FIREBASE_CLIENT_EMAIL'))) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!normalizePrivateKey(getServerEnv('FIREBASE_PRIVATE_KEY'))) missing.push('FIREBASE_PRIVATE_KEY');
  return missing;
}

async function getAdminApp(sdk: AdminSdkModules): Promise<App> {
  const existing = sdk.app.getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const projectId = cleanEnvValue(getServerEnv('FIREBASE_PROJECT_ID'));
  const clientEmail = cleanEnvValue(getServerEnv('FIREBASE_CLIENT_EMAIL'));
  const privateKey = normalizePrivateKey(getServerEnv('FIREBASE_PRIVATE_KEY'));

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(`MISSING_ENV:${getMissingEnvVars().join(',')}`);
  }

  return sdk.app.initializeApp(
    {
      credential: sdk.app.cert({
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
  return (cleanEnvValue(getServerEnv('OWNER_ADMIN_EMAIL')) || DEFAULT_OWNER_EMAIL).toLowerCase();
}

function getDatabaseId(): string {
  return cleanEnvValue(getServerEnv('FIREBASE_DATABASE_ID')) || DEFAULT_DATABASE_ID;
}

function normalizeOrigin(value: string | undefined): string {
  const raw = (value || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).origin.replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

function corsHeaders(req: Request, includeJsonContentType = true): Record<string, string> {
  const allowedOrigins = new Set<string>(
    (getServerEnv('ALLOWED_ORIGINS') || '')
      .split(',')
      .map((o) => normalizeOrigin(o))
      .filter(Boolean)
  );
  // Also allow Netlify's own runtime site/deploy origins (never wildcard *)
  for (const key of ['URL', 'DEPLOY_PRIME_URL', 'DEPLOY_URL']) {
    const netlifyOrigin = normalizeOrigin(getServerEnv(key));
    if (netlifyOrigin) allowedOrigins.add(netlifyOrigin);
  }

  const origin = normalizeOrigin(req.headers.get('origin') || '');
  const requestOrigin = normalizeOrigin(req.url);

  const base: Record<string, string> = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (includeJsonContentType) {
    base['Content-Type'] = 'application/json; charset=utf-8';
  }
  if (origin && (origin === requestOrigin || allowedOrigins.has(origin))) {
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
      message: `Firebase Admin SDK is missing server environment variable(s): ${vars}. In Netlify Environment Variables, ensure they have the "Functions" (Runtime) scope and "Production" deploy context enabled, then trigger "Clear cache and deploy site".`,
    };
  }
  if (
    rawCode === 'ERR_MODULE_NOT_FOUND' ||
    rawCode === 'MODULE_NOT_FOUND' ||
    rawCode === 'ERR_REQUIRE_ESM' ||
    msg.includes('Cannot find module') ||
    msg.includes('Cannot find package')
  ) {
    return {
      status: 503,
      code: 'RUNTIME_MODULE_ERROR',
      message: `Netlify Function could not load a required server dependency (Node ${process.version}). Trigger a clean redeploy (Clear cache and deploy site) with NODE_VERSION=22.`,
    };
  }
  if (
    msg.includes('Failed to parse private key') ||
    msg.includes('Invalid PEM') ||
    msg.includes('DECODER routines') ||
    rawCode === 'ERR_OSSL_UNSUPPORTED'
  ) {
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
  if (rawCode === '5' || msg.includes('NOT_FOUND')) {
    return {
      status: 503,
      code: 'DATABASE_NOT_FOUND',
      message:
        'Configured Firestore database ID was not found. Verify FIREBASE_DATABASE_ID in Netlify Environment Variables (expected ai-studio-256e093d-b19f-4aed-93a2-c424213bd7ba).',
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
    code: rawCode || 'SERVER_ERROR',
    message:
      'Could not update the student password due to a server error. Please check Netlify function logs for admin-reset-student-password.',
  };
}

async function handleRequest(req: Request, _context: Context): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req, false) });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(req, 405, {
      error: 'Method not allowed. Use GET (status) or POST (update password).',
    });
  }

  const reqUrl = new URL(req.url);
  const authHeader = req.headers.get('authorization') || '';
  const isHealthCheck =
    req.method === 'GET' &&
    (reqUrl.searchParams.get('health') === '1' || !authHeader.startsWith('Bearer '));

  // Check required Netlify environment variables BEFORE loading/initializing Admin SDK
  const missing = getMissingEnvVars();

  // Safe GET health-check so direct endpoint confirms the function is deployed & running
  // without exposing any credentials, emails, project IDs, or private keys.
  if (isHealthCheck) {
    if (missing.length > 0) {
      console.warn('Missing Firebase Admin env vars (health check):', {
        missing,
        netlifyContext: getServerEnv('CONTEXT') || 'unknown',
        ...getEnvRuntimeAvailability(),
      });
    }
    return jsonResponse(req, 200, {
      ok: true,
      function: 'admin-reset-student-password',
      runtime: 'netlify-functions-v2',
      nodeVersion: typeof process !== 'undefined' ? process.version : 'unknown',
      configured: missing.length === 0,
      status: missing.length === 0 ? 'ready' : 'missing_env',
      missingEnv: missing,
      message:
        missing.length === 0
          ? 'Function is running and required Firebase Admin environment variables are present.'
          : `Function is running, but missing Netlify server environment variable(s): ${missing.join(', ')}. Ensure "Functions" scope and "Production" context are enabled, then redeploy.`,
      timestamp: new Date().toISOString(),
    });
  }

  if (missing.length > 0) {
    // Log variable names and runtime API presence only (never values)
    console.warn('Missing Firebase Admin env vars:', {
      missing,
      netlifyContext: getServerEnv('CONTEXT') || 'unknown',
      ...getEnvRuntimeAvailability(),
    });
    if (req.method === 'GET') {
      return jsonResponse(req, 200, {
        configured: false,
        mode: 'unconfigured',
        missingEnv: missing,
        message: `Missing Netlify server environment variable(s): ${missing.join(', ')}. Ensure "Functions" scope and "Production" context are enabled, then redeploy.`,
      });
    }
    return jsonResponse(req, 503, {
      code: 'ADMIN_NOT_CONFIGURED',
      missingEnv: missing,
      error: `Firebase Admin SDK is missing server environment variable(s): ${missing.join(', ')}. In Netlify Environment Variables, ensure they have the "Functions" (Runtime) scope and "Production" deploy context enabled, then trigger "Clear cache and deploy site".`,
    });
  }

  // Load Firebase Admin SDK lazily so any module/runtime issue returns JSON instead of HTTP 502
  let sdk: AdminSdkModules;
  try {
    sdk = await loadAdminSdk();
  } catch (err) {
    console.error('Admin SDK module load error:', (err as { code?: string })?.code || 'load_failed');
    const formatted = formatAdminError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }

  // Verify Owner/Super Admin Firebase ID token
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse(req, 401, {
      error: 'Authentication required. Please sign in as the Owner/Super Admin.',
    });
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return jsonResponse(req, 401, { error: 'Missing authentication token.' });
  }

  let app: App;
  let decoded: import('firebase-admin/auth').DecodedIdToken;
  let callerEmail: string;
  try {
    app = await getAdminApp(sdk);
    decoded = await sdk.auth.getAuth(app).verifyIdToken(token);
    callerEmail = (decoded.email || '').trim().toLowerCase();
  } catch (err) {
    const anyErr = err as { code?: string };
    if (anyErr?.code?.startsWith?.('auth/')) {
      return jsonResponse(req, 401, {
        error: 'Invalid or expired authentication session. Please sign in again.',
      });
    }
    console.error('Admin SDK init/auth error:', anyErr?.code || 'init_failed');
    const formatted = formatAdminError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }

  if (decoded.email_verified !== true || !callerEmail || callerEmail !== getOwnerEmail()) {
    return jsonResponse(req, 403, {
      error: 'Forbidden: Only the verified Owner/Super Admin can manage student passwords.',
    });
  }

  // Owner-only backend readiness check
  if (req.method === 'GET') {
    try {
      const db = sdk.firestore.getFirestore(app, getDatabaseId());
      await db.collection('publicInfo').doc('institute').get();
      return jsonResponse(req, 200, {
        configured: true,
        mode: 'service_account',
      });
    } catch (err) {
      console.error('Admin SDK status check error:', (err as { code?: string })?.code || 'status_failed');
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
    const adminAuth = sdk.auth.getAuth(app);
    const db = sdk.firestore.getFirestore(app, getDatabaseId());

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
      passwordResetAt: sdk.firestore.FieldValue.serverTimestamp(),
      passwordResetBy: decoded.uid,
      updatedAt: sdk.firestore.FieldValue.serverTimestamp(),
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
      createdAt: sdk.firestore.FieldValue.serverTimestamp(),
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
}

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleRequest(req, context);
  } catch (err) {
    // Final safety net so Netlify always returns structured JSON instead of an opaque 502
    console.error('Unhandled password function error:', (err as { code?: string })?.code || 'unexpected_error');
    const formatted = formatAdminError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }
};
