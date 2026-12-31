import { cert, getApps, initializeApp as initializeAdminApp, type App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { FieldValue as AdminFieldValue, getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

// Load Firebase projectId & firestoreDatabaseId safely from provisioned config
let FIREBASE_PROJECT_ID = '';
let FIREBASE_DATABASE_ID = '';
try {
  const cfgRaw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  const cfg = JSON.parse(cfgRaw) as { projectId?: string; firestoreDatabaseId?: string };
  FIREBASE_PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || cfg.projectId || '').trim();
  FIREBASE_DATABASE_ID = (process.env.FIREBASE_DATABASE_ID || cfg.firestoreDatabaseId || '').trim();
} catch {
  FIREBASE_PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || '').trim();
  FIREBASE_DATABASE_ID = (process.env.FIREBASE_DATABASE_ID || '').trim();
}

const ADMIN_APP_NAME = 'leh-express-admin';

function cleanServerEnv(value: string | undefined): string {
  let result = (value || '').replace(/^\uFEFF/, '').trim();
  for (let i = 0; i < 4; i++) {
    const before = result;
    if (result.endsWith(',') || result.endsWith(';')) {
      result = result.slice(0, -1).trim();
    }
    if (result.startsWith('\\"') && result.endsWith('\\"') && result.length >= 4) {
      result = result.slice(2, -2).trim();
    } else if (
      result.length >= 2 &&
      ((result.startsWith('"') && result.endsWith('"')) ||
        (result.startsWith("'") && result.endsWith("'")) ||
        (result.startsWith('`') && result.endsWith('`')))
    ) {
      result = result.slice(1, -1).trim();
    }
    if (result === before) break;
  }
  return result;
}

function normalizeServerPrivateKey(raw: string | undefined): string {
  let value = cleanServerEnv(raw);
  if (!value) return '';

  // Support full service-account JSON or "private_key": "..." snippet
  if (value.startsWith('{') && value.endsWith('}')) {
    try {
      const parsed = JSON.parse(value) as { private_key?: unknown };
      if (typeof parsed.private_key === 'string') {
        value = cleanServerEnv(parsed.private_key);
      }
    } catch {
      // Fall through to regex extraction
    }
  } else {
    const dq = value.match(/"private_key"\s*:\s*"((?:[^"\\]|\\.|[\r\n])*)"/i);
    if (dq && dq[1]) {
      value = cleanServerEnv(dq[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
    }
  }

  for (let i = 0; i < 3; i++) {
    const next = value
      .replace(/\\\\r\\\\n/g, '\n')
      .replace(/\\\\n/g, '\n')
      .replace(/\\\\r/g, '\n')
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\n');
    if (next === value) break;
    value = next;
  }
  value = cleanServerEnv(value.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));

  if (!/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(value)) {
    const compact = value.replace(/\s+/g, '');
    if (compact.length >= 200 && /^[A-Za-z0-9+/=]+$/.test(compact)) {
      try {
        const decoded = Buffer.from(compact, 'base64').toString('utf8');
        if (
          /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(decoded) &&
          /-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(decoded)
        ) {
          value = decoded.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        }
      } catch {
        // Leave value untouched so error handler reports invalid PEM
      }
    }
  }

  const pemMatch = value.match(/(-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----)([\s\S]*?)(-----END \2-----)/);
  if (pemMatch) {
    const compactBody = pemMatch[3].replace(/\s+/g, '');
    if (compactBody && /^[A-Za-z0-9+/=]+$/.test(compactBody)) {
      const lines = compactBody.match(/.{1,64}/g) || [compactBody];
      return `${pemMatch[1]}\n${lines.join('\n')}\n${pemMatch[4]}`;
    }
  }
  return value.trim();
}

function getFirebaseAdminMode(): 'service_account' | 'adc' {
  const email = cleanServerEnv(process.env.FIREBASE_CLIENT_EMAIL);
  const key = normalizeServerPrivateKey(process.env.FIREBASE_PRIVATE_KEY);
  if (FIREBASE_PROJECT_ID && email && key) {
    return 'service_account';
  }
  return 'adc';
}

function getFirebaseAdminApp(): AdminApp {
  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const clientEmail = cleanServerEnv(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizeServerPrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (FIREBASE_PROJECT_ID && clientEmail && privateKey) {
    return initializeAdminApp(
      {
        credential: cert({
          projectId: FIREBASE_PROJECT_ID,
          clientEmail,
          privateKey,
        }),
        projectId: FIREBASE_PROJECT_ID,
      },
      ADMIN_APP_NAME
    );
  }

  return initializeAdminApp(
    FIREBASE_PROJECT_ID ? { projectId: FIREBASE_PROJECT_ID } : {},
    ADMIN_APP_NAME
  );
}

function getServerAdminFirestore(app: AdminApp) {
  return FIREBASE_DATABASE_ID && FIREBASE_DATABASE_ID !== '(default)'
    ? getAdminFirestore(app, FIREBASE_DATABASE_ID)
    : getAdminFirestore(app);
}

function formatAdminSdkError(err: unknown): { status: number; code: string; message: string } {
  const anyErr = err as { code?: string | number; message?: string };
  const rawCode = String(anyErr?.code || '');
  const msg = String(anyErr?.message || '');
  if (msg.includes('Failed to parse private key') || msg.includes('Invalid PEM')) {
    return {
      status: 503,
      code: 'INVALID_PRIVATE_KEY',
      message:
        'FIREBASE_PRIVATE_KEY could not be parsed as a valid PEM key. Check your server environment variable formatting.',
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
        'Firebase Admin SDK does not have IAM permission on this project. Grant roles/firebaseauth.admin and roles/datastore.user to the server service account (or configure FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY on Netlify).',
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
    message: 'Could not complete the Firebase Authentication password update. Please check server logs.',
  };
}

// Persistent local uploads directory (protected against path traversal)
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Cache Google public X.509 certificates for verifying Firebase ID tokens (RS256, zero IAM needed)
let cachedCerts: { certs: Record<string, string>; expiresAt: number } = { certs: {}, expiresAt: 0 };

async function getGoogleCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < cachedCerts.expiresAt && Object.keys(cachedCerts.certs).length > 0) {
    return cachedCerts.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error('Unable to fetch Firebase public signing certificates.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  cachedCerts = { certs, expiresAt: now + maxAgeMs };
  return certs;
}

const OWNER_ADMIN_EMAIL = (process.env.OWNER_ADMIN_EMAIL || 'g.ishaq2007@gmail.com')
  .trim()
  .toLowerCase();
const VAULT_DIR = path.resolve(__dirname, 'data');
const VAULT_FILE = path.resolve(VAULT_DIR, 'password-vault.json');
const VAULT_KEY_RAW = (process.env.PASSWORD_VAULT_KEY || '').trim();
const REAUTH_MAX_AGE_SECONDS = 300; // 5 minutes
const STUDENT_ID_RE = /^[a-zA-Z0-9_\-]{3,32}$/;

let cachedVaultKey: Buffer | null = null;

function isVaultConfigured(): boolean {
  return VAULT_KEY_RAW.length >= 32;
}

function getVaultKey(): Buffer {
  if (!isVaultConfigured()) {
    throw new Error('VAULT_NOT_CONFIGURED');
  }
  if (!cachedVaultKey) {
    cachedVaultKey = crypto.scryptSync(VAULT_KEY_RAW, 'leh-password-vault-v1', 32);
  }
  return cachedVaultKey;
}

interface EncryptedVaultRecord {
  studentId: string;
  authUid?: string;
  email?: string;
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
  version: 1;
}

function readVaultMap(): Record<string, EncryptedVaultRecord> {
  if (!fs.existsSync(VAULT_FILE)) return {};
  try {
    const raw = fs.readFileSync(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, EncryptedVaultRecord>;
  } catch {
    return {};
  }
}

function writeVaultMap(records: Record<string, EncryptedVaultRecord>): void {
  fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
  const tempPath = path.resolve(VAULT_DIR, `password-vault.${crypto.randomUUID()}.tmp`);
  if (!tempPath.startsWith(VAULT_DIR + path.sep)) {
    throw new Error('Invalid vault path.');
  }
  fs.writeFileSync(tempPath, JSON.stringify(records, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tempPath, VAULT_FILE);
}

function encryptVaultPassword(studentId: string, password: string): {
  iv: string;
  tag: string;
  ciphertext: string;
} {
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(studentId, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptVaultPassword(record: EncryptedVaultRecord): string {
  const key = getVaultKey();
  const iv = Buffer.from(record.iv, 'base64');
  const tag = Buffer.from(record.tag, 'base64');
  const ciphertext = Buffer.from(record.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(record.studentId, 'utf8'));
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  authTime?: number;
}

function decodeBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  if (!FIREBASE_PROJECT_ID) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
    payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`
  ) {
    return null;
  }

  let certs = await getGoogleCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    // Handle key rotation before cache expiry
    certs = await getGoogleCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = decodeBase64Url(sigB64);
  if (!verifier.verify(certPem, sigBuf)) return null;

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: Boolean(payload.email_verified),
    authTime: typeof payload.auth_time === 'number' ? payload.auth_time : undefined,
  };
}

interface AuthenticatedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in first.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const user = await verifyFirebaseIdToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session token.' });
      return;
    }
    req.firebaseUser = user;
    next();
  } catch {
    res.status(401).json({ error: 'Could not verify authentication session.' });
  }
}

function isVerifiedOwner(user?: VerifiedFirebaseUser): boolean {
  return Boolean(
    user &&
      user.emailVerified === true &&
      user.email &&
      user.email.trim().toLowerCase() === OWNER_ADMIN_EMAIL
  );
}

function requireOwner(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    if (!isVerifiedOwner(req.firebaseUser)) {
      res.status(403).json({ error: 'Only the verified owner admin can access the password vault.' });
      return;
    }
    next();
  });
}

function requireFreshReauth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authTime = req.firebaseUser?.authTime;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof authTime !== 'number' || nowSec - authTime > REAUTH_MAX_AGE_SECONDS) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({
      code: 'REAUTH_REQUIRED',
      error: 'Please re-authenticate to reveal or copy a student password.',
    });
    return;
  }
  next();
}

// Strict magic-byte validator so renamed executables cannot be uploaded
function detectFileType(buffer: Buffer): { ext: string; mime: string } | null {
  if (buffer.length < 4) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  // PDF: %PDF-
  if (buffer.slice(0, 5).toString('ascii') === '%PDF-') {
    return { ext: '.pdf', mime: 'application/pdf' };
  }
  // Legacy DOC (OLE Compound File): D0 CF 11 E0
  if (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
    return { ext: '.doc', mime: 'application/msword' };
  }
  // DOCX (ZIP archive): PK\x03\x04
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return {
      ext: '.docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }
  return null;
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB limit (supports crisp screenshots & PDFs)

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function sanitizeFileName(raw: string): string {
  return path
    .basename(raw)
    .replace(/[^a-zA-Z0-9._\- ]/g, '_')
    .slice(0, 140);
}

// Shared server-side Gemini client (API key stays strictly in server process.env)
let cachedGeminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedGeminiClient;
}

const MAX_STUDENT_PHOTO_VERIFY_BYTES = 5 * 1024 * 1024;
const PHOTO_VERIFY_WINDOW_MS = 10 * 60 * 1000;
const PHOTO_VERIFY_MAX_PER_WINDOW = 40;
const photoVerifyBuckets = new Map<string, number[]>();

function checkPhotoVerifyRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const cutoff = now - PHOTO_VERIFY_WINDOW_MS;
  const recent = (photoVerifyBuckets.get(clientKey) || []).filter((t) => t > cutoff);
  if (recent.length >= PHOTO_VERIFY_MAX_PER_WINDOW) {
    photoVerifyBuckets.set(clientKey, recent);
    return false;
  }
  recent.push(now);
  photoVerifyBuckets.set(clientKey, recent);
  // Periodically prune stale IP buckets
  if (photoVerifyBuckets.size > 500) {
    for (const [k, list] of photoVerifyBuckets.entries()) {
      const alive = list.filter((t) => t > cutoff);
      if (alive.length === 0) {
        photoVerifyBuckets.delete(k);
      } else {
        photoVerifyBuckets.set(k, alive);
      }
    }
  }
  return true;
}

const PHOTO_VERIFICATION_SCHEMA = {
  type: 'object',
  properties: {
    hasHumanFace: {
      type: 'boolean',
      description: 'True only if a real live human face is clearly present (not a drawing, cartoon, doll, statue, bed, product, wallpaper, animal, or blank image).',
    },
    faceCount: {
      type: 'integer',
      description: 'Exact number of distinct human faces visible in the photograph.',
    },
    isNonFaceScene: {
      type: 'boolean',
      description: 'True if the photo mainly shows a bed, bedroom, room, furniture, product, food, wallpaper, landscape, animal, screenshot, document, or non-portrait object.',
    },
    isFrontFacing: {
      type: 'boolean',
      description: 'True only if the face is looking straight toward the camera (not a side profile, not heavily turned left/right or tilted up/down).',
    },
    isCompleteFaceVisible: {
      type: 'boolean',
      description: 'True only if the full face from forehead/eyebrows down through both cheeks, nose, mouth, and chin is completely inside the frame and not cropped.',
    },
    eyesVisible: {
      type: 'boolean',
      description: 'True only if BOTH eyes are clearly visible and uncovered (no sunglasses, dark tinted glasses, hands, fingers, hair, eye mask, or glare blocking either eye).',
    },
    noseVisible: {
      type: 'boolean',
      description: 'True only if the entire nose (bridge, tip, and nostrils area) is clearly visible and uncovered by any hand, fingers, mask, scarf, dupatta, sleeve, phone, or object.',
    },
    mouthVisible: {
      type: 'boolean',
      description: 'True only if the mouth and lips are clearly visible and uncovered by any hand, fingers, face mask, scarf, dupatta, collar, microphone, phone, or object.',
    },
    chinVisible: {
      type: 'boolean',
      description: 'True only if the chin and jawline are clearly visible and uncovered and not cropped out.',
    },
    handCoveringFace: {
      type: 'boolean',
      description: 'True if any hand, fingers, wrist, or arm touches, crosses, blocks, or covers the eyes, nose, mouth, lips, cheeks, or chin.',
    },
    hasMaskOrScarf: {
      type: 'boolean',
      description: 'True if a surgical mask, cloth face mask, N95, niqab, scarf, dupatta, bandana, muffler, or collar covers any part of the nose, mouth, or chin.',
    },
    hasSunglasses: {
      type: 'boolean',
      description: 'True if the person is wearing sunglasses, dark shades, or heavily tinted/reflective glasses hiding the eyes.',
    },
    isBlurred: {
      type: 'boolean',
      description: 'True if the face is heavily blurred, out of focus, pixelated, or shows strong motion blur making facial details unclear.',
    },
    detectedIssues: {
      type: 'array',
      items: { type: 'string' },
      description: 'Short snake_case issue tags for every problem found (e.g., hand_covering_nose, hand_covering_mouth, face_mask, sunglasses, scarf_covering_face, side_profile, partial_face, blurred_face, no_human_face, multiple_faces, bed_or_object_photo, product_image, wallpaper_or_landscape). Empty array if none.',
    },
    occludingObject: {
      type: 'string',
      description: 'Brief name of any object covering the face (e.g., "hand", "face mask", "sunglasses", "scarf", "phone") or "none".',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Confidence in the full-face visibility decision. Use "high" only when unambiguously clear.',
    },
    reason: {
      type: 'string',
      description: 'One concise plain-English sentence telling the student what was detected and how to fix it (or confirming full face visibility). Never claim identity verification.',
    },
  },
  required: [
    'hasHumanFace',
    'faceCount',
    'isNonFaceScene',
    'isFrontFacing',
    'isCompleteFaceVisible',
    'eyesVisible',
    'noseVisible',
    'mouthVisible',
    'chinVisible',
    'handCoveringFace',
    'hasMaskOrScarf',
    'hasSunglasses',
    'isBlurred',
    'detectedIssues',
    'occludingObject',
    'confidence',
    'reason',
  ],
} as const;

interface RawOcclusionVerdict {
  hasHumanFace?: boolean;
  faceCount?: number;
  isNonFaceScene?: boolean;
  isFrontFacing?: boolean;
  isCompleteFaceVisible?: boolean;
  eyesVisible?: boolean;
  noseVisible?: boolean;
  mouthVisible?: boolean;
  chinVisible?: boolean;
  handCoveringFace?: boolean;
  hasMaskOrScarf?: boolean;
  hasSunglasses?: boolean;
  isBlurred?: boolean;
  detectedIssues?: string[];
  occludingObject?: string;
  confidence?: 'high' | 'medium' | 'low';
  reason?: string;
}

function buildStrictPhotoVerdict(raw: RawOcclusionVerdict): {
  passed: boolean;
  status: 'pending_review' | 'flagged' | 'rejected';
  decision: 'passed' | 'manual_review' | 'rejected';
  flags: string[];
  rejectionReason?: string;
  warnings: string[];
  summary: string;
  faceCount: number;
  confidence: 'high' | 'medium' | 'low';
  backendChecked: true;
} {
  const faceCount =
    typeof raw.faceCount === 'number' && Number.isFinite(raw.faceCount)
      ? Math.max(0, Math.round(raw.faceCount))
      : raw.hasHumanFace
      ? 1
      : 0;
  const confidence: 'high' | 'medium' | 'low' =
    raw.confidence === 'high' || raw.confidence === 'medium' || raw.confidence === 'low'
      ? raw.confidence
      : 'low';

  const reasons: string[] = [];
  const flags: string[] = [];

  if (raw.isNonFaceScene || !raw.hasHumanFace || faceCount === 0) {
    flags.push('face_missing');
    reasons.push(
      raw.isNonFaceScene
        ? 'No valid student portrait detected (object, bed, product, wallpaper, or non-face image rejected).'
        : 'No real human face was detected in this photograph.'
    );
  } else if (faceCount > 1) {
    flags.push('multiple_faces');
    reasons.push(`Multiple faces (${faceCount}) detected. Please upload a solo photograph showing only the student.`);
  } else {
    if (raw.handCoveringFace) {
      flags.push('hand_covering_face');
      const coveredParts: string[] = [];
      if (!raw.eyesVisible) coveredParts.push('eyes');
      if (!raw.noseVisible) coveredParts.push('nose');
      if (!raw.mouthVisible) coveredParts.push('mouth');
      if (!raw.chinVisible) coveredParts.push('chin');
      reasons.push(
        coveredParts.length > 0
          ? `A hand is covering your ${coveredParts.join(', ')}. Please lower your hand so your entire face is clearly visible.`
          : 'A hand is blocking part of your face. Please lower your hand and retake the photograph.'
      );
    }
    if (raw.hasMaskOrScarf) {
      flags.push('mask_or_scarf');
      reasons.push(
        'A face mask, scarf, or cloth appears to cover your face. Please remove face coverings so your nose, mouth, and chin are fully visible.'
      );
    }
    if (raw.hasSunglasses) {
      flags.push('sunglasses');
      reasons.push(
        'Sunglasses or dark/tinted glasses detected. Please remove them so both eyes are clearly visible.'
      );
    }

    const hiddenFeatures: string[] = [];
    if (!raw.eyesVisible) {
      flags.push('eyes_not_visible');
      hiddenFeatures.push('both eyes');
    }
    if (!raw.noseVisible) {
      flags.push('nose_not_visible');
      hiddenFeatures.push('nose');
    }
    if (!raw.mouthVisible) {
      flags.push('mouth_not_visible');
      hiddenFeatures.push('mouth');
    }
    if (!raw.chinVisible) {
      flags.push('chin_not_visible');
      hiddenFeatures.push('chin');
    }
    if (hiddenFeatures.length > 0 && !raw.handCoveringFace && !raw.hasMaskOrScarf && !raw.hasSunglasses) {
      reasons.push(
        `Important facial features are not clearly visible (${hiddenFeatures.join(', ')}). Please upload an unobstructed front-facing photograph.`
      );
    }

    if (!raw.isFrontFacing) {
      flags.push('side_profile');
      reasons.push(
        'Side profile or heavily turned head detected. Please look straight toward the camera.'
      );
    }
    if (!raw.isCompleteFaceVisible) {
      flags.push('face_cropped');
      reasons.push(
        'Partial or cropped face detected. Make sure your complete face from forehead to chin fits inside the frame.'
      );
    }
    if (raw.isBlurred) {
      flags.push('excessive_blur');
      reasons.push(
        'The photograph is too blurry or out of focus. Please upload a sharp, clear photo of your face.'
      );
    }
  }

  const extraIssues = Array.isArray(raw.detectedIssues)
    ? raw.detectedIssues
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40))
    : [];

  for (const issue of extraIssues) {
    if (!flags.includes(issue)) {
      flags.push(issue);
    }
  }

  // Strictly reject if any visibility/occlusion/pose/blur/non-face rule failed
  if (reasons.length > 0) {
    const uniqueReasons = Array.from(new Set(reasons));
    const combined =
      uniqueReasons.join(' ') +
      (raw.occludingObject && raw.occludingObject.toLowerCase() !== 'none' && !uniqueReasons.join(' ').toLowerCase().includes(raw.occludingObject.toLowerCase())
        ? ` Detected obstruction: ${raw.occludingObject}.`
        : '');
    const rejectionReason = combined.slice(0, 380);
    return {
      passed: false,
      status: 'rejected',
      decision: 'rejected',
      flags: Array.from(new Set(flags)).slice(0, 12),
      rejectionReason,
      warnings: [rejectionReason],
      summary: `Rejected: ${rejectionReason} Does not confirm identity.`.slice(0, 400),
      faceCount,
      confidence,
      backendChecked: true,
    };
  }

  // No clear failure flags, but model confidence is not high -> send for manual admin review
  if (confidence !== 'high') {
    const warning =
      'Full-face visibility could not be confirmed with high confidence. This photo will be sent for manual administrator review before acceptance.';
    return {
      passed: true,
      status: 'flagged',
      decision: 'manual_review',
      flags: Array.from(new Set([...flags, 'manual_review_recommended'])),
      warnings: [warning],
      summary:
        `Flagged for manual review (${confidence} confidence): automated check could not confirm unobstructed full-face visibility. Does not confirm identity.`.slice(
          0,
          400
        ),
      faceCount,
      confidence,
      backendChecked: true,
    };
  }

  // All facial landmarks clearly visible & unobstructed with high confidence
  return {
    passed: true,
    status: 'pending_review',
    decision: 'passed',
    flags: [],
    warnings: [],
    summary:
      'Backend occlusion check passed: single front-facing human face with eyes, nose, mouth, and chin visible. Pending manual admin approval (does not confirm identity).'.slice(
        0,
        400
      ),
    faceCount,
    confidence,
    backendChecked: true,
  };
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'LEARN & EARN HUB API' });
  });

  // Optional allowlisted CORS support for /api/* (e.g. when frontend is hosted on Netlify with VITE_API_BASE_URL)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (allowedOrigins.length > 0) {
    app.use('/api', (req: Request, res: Response, next: NextFunction) => {
      const origin = String(req.headers.origin || '').replace(/\/+$/, '');
      if (origin && allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  // Strict backend full-face visibility & occlusion verification (revalidated on submit before Firestore save)
  app.all('/api/verify-student-photo', (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).json({ error: 'Method not allowed. Use POST /api/verify-student-photo.' });
      return;
    }
    next();
  });

  app.post('/api/verify-student-photo', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp =
      String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
        .split(',')[0]
        .trim();
    if (!checkPhotoVerifyRateLimit(clientIp)) {
      res.status(429).json({
        passed: false,
        status: 'rejected',
        decision: 'rejected',
        error: 'Too many photo verification attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('multipart/form-data')) {
      res.status(400).json({
        passed: false,
        status: 'rejected',
        decision: 'rejected',
        error: 'Student photograph must be uploaded as multipart/form-data.',
      });
      return;
    }

    upload.single('photo')(req, res, async (err: unknown) => {
      if (err) {
        const isTooLarge = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
        res.status(isTooLarge ? 413 : 400).json({
          passed: false,
          status: 'rejected',
          decision: 'rejected',
          error: isTooLarge
            ? 'Student photograph exceeds the allowed size limit (max 5 MB).'
            : 'Invalid photograph upload request.',
        });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({
          passed: false,
          status: 'rejected',
          decision: 'rejected',
          error: 'Please upload a valid JPG, JPEG, or PNG student photograph.',
        });
        return;
      }

      if (file.buffer.length > MAX_STUDENT_PHOTO_VERIFY_BYTES) {
        res.status(413).json({
          passed: false,
          status: 'rejected',
          decision: 'rejected',
          error: 'Image size must be 5 MB or smaller.',
        });
        return;
      }

      // Magic-byte validation prevents renamed non-image files from bypassing checks
      const detected = detectFileType(file.buffer);
      if (!detected || (detected.ext !== '.jpg' && detected.ext !== '.png')) {
        res.status(400).json({
          passed: false,
          status: 'rejected',
          decision: 'rejected',
          error: 'Only valid JPG, JPEG, and PNG image files are accepted.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          code: 'VERIFIER_UNAVAILABLE',
          error: 'Backend photo occlusion verifier is temporarily unavailable. Please try again later.',
        });
        return;
      }

      try {
        const base64Data = file.buffer.toString('base64');
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'You are a strict student-ID portrait quality and occlusion inspector. Inspect the uploaded photo VERY carefully for ANY obstruction covering the eyes, nose, mouth, lips, or chin — especially a HAND or fingers covering the nose/mouth, face masks, surgical masks, scarves, dupattas, sunglasses, sleeves, phones, hair, side profiles, partial/cropped faces, blur, or non-face scenes (beds, bedrooms, furniture, products, wallpapers, landscapes, animals, drawings, cartoons). Be STRICT: if a hand or any object covers even part of the nose, mouth, eyes, or chin, set the corresponding visibility boolean to FALSE and set handCoveringFace/hasMaskOrScarf/hasSunglasses accordingly. Never claim to verify a person’s real identity. Return only valid JSON matching the schema.',
          input: [
            {
              type: 'image',
              mime_type: detected.mime,
              data: base64Data,
            },
            {
              type: 'text',
              text: 'Strictly inspect whether this image is a clear, sharp, front-facing, solo real human face photograph with BOTH eyes, entire nose, mouth/lips, and chin completely uncovered and visible. Reject if ANY hand, finger, mask, scarf, sunglasses, or object covers facial features, if blurred, side profile, partial face, multiple faces, or non-face scene (such as a bed, product, wallpaper, or landscape).',
            },
          ],
          generation_config: { thinking_level: 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: PHOTO_VERIFICATION_SCHEMA,
          },
          store: false,
        });

        const text = interaction.output_text;
        if (!text) {
          throw new Error('Empty verification response');
        }
        const parsed = JSON.parse(text) as RawOcclusionVerdict;
        const verdict = buildStrictPhotoVerdict(parsed);
        res.json(verdict);
      } catch (verifyErr) {
        console.error('Photo occlusion verification error:', verifyErr);
        res.status(502).json({
          code: 'VERIFIER_FAILED',
          error: 'Could not complete backend face visibility verification. Please try again.',
        });
      }
    });
  });

  // Always return JSON for unsupported methods on /api/uploads
  app.all('/api/uploads', (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).json({
        error: 'Method not allowed. Use POST /api/uploads with multipart/form-data.',
      });
      return;
    }
    next();
  });

  // Secure authenticated file upload (payment screenshots, assignments, submissions, student photos)
  app.post('/api/uploads', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('multipart/form-data')) {
      res.status(400).json({
        error: 'Invalid upload request. Files must be sent as multipart/form-data.',
      });
      return;
    }

    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const isTooLarge = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
        const message = isTooLarge
          ? 'File size exceeds the 8 MB limit. Please upload a smaller JPG, PNG, or PDF file.'
          : err instanceof multer.MulterError
          ? `Upload error: ${err.message}`
          : 'Invalid file upload request. Please try again.';
        res.status(isTooLarge ? 413 : 400).json({ error: message });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: 'Please select a valid non-empty file to upload.' });
        return;
      }

      const purpose = String(req.body?.purpose || 'general');
      const detected = detectFileType(file.buffer);
      if (!detected) {
        res.status(400).json({
          error:
            purpose === 'submission'
              ? 'Unsupported file format. Please upload a valid JPG, JPEG, PNG, or PDF file.'
              : 'Unsupported file format. Only valid JPG, PNG, PDF, DOC, or DOCX files are accepted.',
        });
        return;
      }

      const allowedByPurpose: Record<string, string[]> = {
        payment_proof: ['.jpg', '.png', '.pdf'],
        photo: ['.jpg', '.png'],
        assignment: ['.jpg', '.png', '.pdf', '.doc', '.docx'],
        submission: ['.jpg', '.png', '.pdf'],
        general: ['.jpg', '.png', '.pdf'],
      };
      const allowed = allowedByPurpose[purpose] || allowedByPurpose.general;
      if (!allowed.includes(detected.ext)) {
        res.status(400).json({
          error:
            purpose === 'photo'
              ? 'Student photo must be a JPG or PNG image.'
              : purpose === 'payment_proof'
              ? 'Payment screenshot must be a JPG, PNG, or PDF file.'
              : purpose === 'submission'
              ? 'Assignment submissions must be JPG, JPEG, PNG, or PDF files.'
              : 'File type is not permitted for this upload.',
        });
        return;
      }

      const safeFilename = `${crypto.randomUUID()}${detected.ext}`;
      const targetPath = path.resolve(UPLOADS_DIR, safeFilename);
      if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }

      try {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
        fs.writeFileSync(targetPath, file.buffer);
      } catch (writeErr) {
        console.error('Upload disk write error:', writeErr);
        res.status(500).json({
          error: 'Could not save uploaded file on the server. Please try again.',
        });
        return;
      }

      const cleanOriginal = sanitizeFileName(file.originalname || `file${detected.ext}`);
      const fileType =
        detected.mime.startsWith('image/')
          ? 'image'
          : detected.mime === 'application/pdf'
          ? 'pdf'
          : 'document';

      res.status(201).json({
        url: `/api/uploads/${safeFilename}`,
        name: cleanOriginal,
        mimeType: detected.mime,
        fileType,
        size: file.buffer.length,
      });
    });
  });

  // Serve validated uploaded files with nosniff header and strict filename validation
  app.get('/api/uploads/:filename', (req: Request, res: Response) => {
    const rawName = String(req.params.filename || '');
    if (!/^[a-f0-9\-]+\.(jpg|png|pdf|doc|docx)$/i.test(rawName)) {
      res.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }
    const targetPath = path.resolve(UPLOADS_DIR, rawName);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const ext = path.extname(rawName).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    const wantsDownload = req.query.download === '1';
    const rawDlName = typeof req.query.name === 'string' ? sanitizeFileName(req.query.name) : rawName;
    const downloadName = rawDlName.replace(/["\r\n]/g, '') || rawName;
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (wantsDownload || ext === '.doc' || ext === '.docx') {
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${downloadName}"`);
    }
    const stream = fs.createReadStream(targetPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to read uploaded file.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  // ---- Owner-Only Student Password Management (Firebase Admin SDK) ----
  app.get('/api/admin/students/reset-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isVerifiedOwner(req.firebaseUser)) {
      res.status(403).json({ error: 'Only the verified Owner/Super Admin can check password management status.' });
      return;
    }
    const mode = getFirebaseAdminMode();
    try {
      const adminApp = getFirebaseAdminApp();
      const adminDb = getServerAdminFirestore(adminApp);
      await adminDb.collection('publicInfo').doc('institute').get();
      res.json({ configured: true, mode });
    } catch (err) {
      const formatted = formatAdminSdkError(err);
      res.json({
        configured: false,
        mode,
        error: formatted.message,
      });
    }
  });

  app.post('/api/admin/students/reset-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isVerifiedOwner(req.firebaseUser)) {
      res.status(403).json({
        error: 'Forbidden: Only the verified Owner/Super Admin can manage student passwords.',
      });
      return;
    }

    const rawStudentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
    const requestedAuthUid = typeof req.body?.authUid === 'string' ? req.body.authUid.trim() : '';
    const rawPassword =
      typeof req.body?.customPassword === 'string'
        ? req.body.customPassword
        : typeof req.body?.newPassword === 'string'
        ? req.body.newPassword
        : '';
    const trimmedPassword = rawPassword.trim();

    if (!STUDENT_ID_RE.test(rawStudentId)) {
      res.status(400).json({ error: 'Invalid Student ID.' });
      return;
    }
    if (trimmedPassword.length < 8 || trimmedPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }
    if (!/[A-Za-z]/.test(trimmedPassword) || !/\d/.test(trimmedPassword)) {
      res.status(400).json({
        error: 'For better security, include both letters and numbers in the new password.',
      });
      return;
    }

    try {
      const adminApp = getFirebaseAdminApp();
      const adminAuth = getAdminAuth(adminApp);
      const adminDb = getServerAdminFirestore(adminApp);

      let studentDoc = await adminDb.collection('students').doc(rawStudentId).get();
      if (!studentDoc.exists) {
        const qSnap = await adminDb
          .collection('students')
          .where('studentId', '==', rawStudentId)
          .limit(1)
          .get();
        if (!qSnap.empty) {
          studentDoc = qSnap.docs[0];
        }
      }

      if (!studentDoc.exists) {
        res.status(404).json({ error: `Student record "${rawStudentId}" was not found.` });
        return;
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
        res.status(400).json({
          error: 'Student Firebase UID mismatch. Please refresh the student list and try again.',
        });
        return;
      }

      if (!targetUid && studentEmail) {
        const lookedUp = await adminAuth.getUserByEmail(studentEmail);
        targetUid = lookedUp.uid;
      }

      if (!targetUid) {
        res.status(400).json({
          error: 'This student does not have a linked Firebase Authentication account UID.',
        });
        return;
      }

      const caller = req.firebaseUser!;
      const callerEmail = (caller.email || '').trim().toLowerCase();

      if (targetUid === caller.uid) {
        res.status(403).json({
          error: 'Cannot change the Owner/Super Admin password through student password management.',
        });
        return;
      }

      const targetUser = await adminAuth.getUser(targetUid);
      const targetEmail = (targetUser.email || '').trim().toLowerCase();
      if (targetEmail && targetEmail === OWNER_ADMIN_EMAIL) {
        res.status(403).json({
          error: 'Cannot change the Owner/Super Admin password through student password management.',
        });
        return;
      }

      if (targetEmail) {
        const staffSnap = await adminDb
          .collection('staff')
          .where('email', '==', targetEmail)
          .limit(1)
          .get();
        if (!staffSnap.empty) {
          res.status(403).json({
            error: 'Cannot change a staff member password through student password management.',
          });
          return;
        }
      }

      await adminAuth.updateUser(targetUid, { password: trimmedPassword });
      await adminAuth.revokeRefreshTokens(targetUid);

      const studentFullName =
        typeof studentData.fullName === 'string' && studentData.fullName.trim()
          ? studentData.fullName.trim().slice(0, 120)
          : rawStudentId;
      const actorName = callerEmail || 'Owner Admin';

      const batch = adminDb.batch();
      batch.update(studentDoc.ref, {
        authUid: targetUid,
        mustChangePassword: false,
        passwordResetAt: AdminFieldValue.serverTimestamp(),
        passwordResetBy: caller.uid,
        updatedAt: AdminFieldValue.serverTimestamp(),
      });

      const logId = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      batch.set(adminDb.collection('staffAuditLogs').doc(logId), {
        actorUid: caller.uid,
        actorEmail: callerEmail.slice(0, 160),
        actorName: actorName.slice(0, 120),
        actorRole: 'owner',
        action: 'student_password_changed',
        targetType: 'students',
        targetId: rawStudentId,
        details: `Updated Firebase Auth password for ${studentFullName} (${rawStudentId}) by ${actorName}.`,
        createdAt: AdminFieldValue.serverTimestamp(),
      });
      await batch.commit();

      res.json({
        updated: true,
        studentId: rawStudentId,
        studentName: studentFullName,
        authUid: targetUid,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error(
        'Student password update failed:',
        (err as { code?: string })?.code || 'unknown_error'
      );
      const formatted = formatAdminSdkError(err);
      res.status(formatted.status).json({ code: formatted.code, error: formatted.message });
    }
  });

  // ---- Encrypted Owner-Only Student Password Vault ----
  // Returns configuration status & studentIds with saved entries (never returns passwords or ciphertexts)
  app.get('/api/admin/password-vault/status', requireOwner, (_req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isVaultConfigured()) {
      res.json({
        configured: false,
        studentIds: [],
        message: 'PASSWORD_VAULT_KEY (minimum 32 characters) is not configured on the server yet.',
      });
      return;
    }
    const records = readVaultMap();
    res.json({
      configured: true,
      studentIds: Object.keys(records),
    });
  });

  // Save initial password when owner admin creates a student account for the first time
  app.post('/api/admin/password-vault', requireOwner, (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isVaultConfigured()) {
      res.status(503).json({
        code: 'VAULT_NOT_CONFIGURED',
        error:
          'Password vault is not configured on the server yet. Set PASSWORD_VAULT_KEY (minimum 32 random characters) in your server environment secrets and restart the server. Password was not saved to the vault.',
      });
      return;
    }
    const rawStudentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawAuthUid = typeof req.body?.authUid === 'string' ? req.body.authUid.trim().slice(0, 128) : '';
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 160) : '';

    if (!STUDENT_ID_RE.test(rawStudentId)) {
      res.status(400).json({ error: 'Invalid student ID.' });
      return;
    }
    if (rawPassword.length < 6 || rawPassword.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    try {
      const records = readVaultMap();
      if (records[rawStudentId]) {
        res.status(409).json({
          code: 'ALREADY_EXISTS',
          error: 'An initial password entry already exists for this student.',
        });
        return;
      }
      const encrypted = encryptVaultPassword(rawStudentId, rawPassword);
      const updatedAt = new Date().toISOString();
      records[rawStudentId] = {
        studentId: rawStudentId,
        ...(rawAuthUid ? { authUid: rawAuthUid } : {}),
        ...(rawEmail ? { email: rawEmail } : {}),
        iv: encrypted.iv,
        tag: encrypted.tag,
        ciphertext: encrypted.ciphertext,
        updatedAt,
        version: 1,
      };
      writeVaultMap(records);
      res.status(201).json({ saved: true, studentId: rawStudentId, updatedAt });
    } catch {
      res.status(500).json({ error: 'Could not save encrypted password to the vault.' });
    }
  });

  // Reveal decrypted password strictly for verified owner admin after fresh re-authentication
  app.post(
    '/api/admin/password-vault/reveal',
    requireOwner,
    requireFreshReauth,
    (req: AuthenticatedRequest, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!isVaultConfigured()) {
        res.status(503).json({
          code: 'VAULT_NOT_CONFIGURED',
          error:
            'Password vault is not configured on the server yet. Set PASSWORD_VAULT_KEY in your server environment secrets.',
        });
        return;
      }
      const rawStudentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      if (!STUDENT_ID_RE.test(rawStudentId)) {
        res.status(400).json({ error: 'Invalid student ID.' });
        return;
      }
      const records = readVaultMap();
      const entry = records[rawStudentId];
      if (!entry) {
        res.status(404).json({
          code: 'NOT_FOUND',
          error: 'Password not available for this student.',
        });
        return;
      }
      try {
        const password = decryptVaultPassword(entry);
        res.json({ studentId: rawStudentId, password, updatedAt: entry.updatedAt });
      } catch {
        res.status(500).json({
          code: 'DECRYPT_FAILED',
          error: 'Could not decrypt this vault entry. Verify PASSWORD_VAULT_KEY matches the key used to save it.',
        });
      }
    }
  );

  // Remove old vault entry when a student changes their password (self-only or owner admin)
  app.post('/api/student/password-vault/clear', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawStudentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
    if (!STUDENT_ID_RE.test(rawStudentId)) {
      res.status(400).json({ error: 'Invalid student ID.' });
      return;
    }
    const records = readVaultMap();
    const entry = records[rawStudentId];
    if (!entry) {
      res.json({ cleared: false });
      return;
    }
    const user = req.firebaseUser;
    const callerEmail = (user?.email || '').trim().toLowerCase();
    const isSelf =
      Boolean(entry.authUid && user?.uid && entry.authUid === user.uid) ||
      Boolean(entry.email && callerEmail && entry.email === callerEmail);
    if (!isVerifiedOwner(user) && !isSelf) {
      res.status(403).json({ error: 'Not authorized to modify this vault entry.' });
      return;
    }
    try {
      delete records[rawStudentId];
      writeVaultMap(records);
      res.json({ cleared: true });
    } catch {
      res.status(500).json({ error: 'Could not clear the old vault entry.' });
    }
  });

  // Always return valid JSON for unmatched /api/* endpoints (never empty body or HTML)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global JSON error handler for /api/* errors (including malformed JSON bodies)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      console.error('API Error:', err);
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        status === 413
          ? 'File size exceeds the allowed upload limit.'
          : status === 400
          ? 'Invalid request payload.'
          : 'An unexpected server error occurred. Please try again.';
      if (!res.headersSent) {
        res.status(status).json({ error: message });
      }
      return;
    }
    next(err);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LEARN & EARN HUB server running on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
