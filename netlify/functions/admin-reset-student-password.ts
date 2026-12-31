import type { Context } from '@netlify/functions';
import crypto from 'node:crypto';

const STUDENT_ID_RE = /^[a-zA-Z0-9_\-]{3,32}$/;
const DEFAULT_OWNER_EMAIL = 'g.ishaq2007@gmail.com';
const DEFAULT_DATABASE_ID = 'ai-studio-256e093d-b19f-4aed-93a2-c424213bd7ba';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/identitytoolkit',
  'https://www.googleapis.com/auth/datastore',
].join(' ');
const REQUEST_TIMEOUT_MS = 12_000;

interface CachedCerts {
  certs: Record<string, string>;
  expiresAt: number;
}

interface CachedAccessToken {
  cacheKey: string;
  token: string;
  expiresAt: number;
}

interface DecodedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

let cachedCerts: CachedCerts = { certs: {}, expiresAt: 0 };
let cachedAccessToken: CachedAccessToken | null = null;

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
    const netlifyEnv = (globalThis as { Netlify?: { env?: { get?: unknown } } }).Netlify?.env;
    hasNetlifyEnv = Boolean(netlifyEnv && typeof netlifyEnv.get === 'function');
  } catch {
    hasNetlifyEnv = false;
  }
  const hasProcessEnv = typeof process !== 'undefined' && Boolean(process.env);
  return { hasNetlifyEnv, hasProcessEnv };
}

function stripOuterWrappers(value: string): string {
  let result = value.replace(/^\uFEFF/, '').trim();
  for (let i = 0; i < 4; i++) {
    const before = result;
    // Strip trailing comma or semicolon copied from JSON or .env files
    if (result.endsWith(',') || result.endsWith(';')) {
      result = result.slice(0, -1).trim();
    }
    // Strip escaped surrounding quotes (e.g. \"-----BEGIN PRIVATE KEY-----\n...\")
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

function cleanEnvValue(value: string | undefined): string {
  return stripOuterWrappers(value || '');
}

function unescapeNewlines(value: string): string {
  let out = value;
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(/\\\\r\\\\n/g, '\n')
      .replace(/\\\\n/g, '\n')
      .replace(/\\\\r/g, '\n')
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\n');
    if (next === out) break;
    out = next;
  }
  return out.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function extractPrivateKeyFromJsonLike(value: string): { extracted: string; foundField: boolean } {
  const trimmed = value.trim();
  // Full JSON object (service account file pasted into FIREBASE_PRIVATE_KEY)
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { private_key?: unknown };
      if (typeof parsed.private_key === 'string') {
        return { extracted: parsed.private_key, foundField: true };
      }
      return { extracted: trimmed, foundField: false };
    } catch {
      // Fall through to regex extraction for malformed/multiline JSON snippets
    }
  }
  // JSON property line (e.g. "private_key": "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n",)
  const doubleQuoted = trimmed.match(/"private_key"\s*:\s*"((?:[^"\\]|\\.|[\r\n])*)"/i);
  if (doubleQuoted && doubleQuoted[1]) {
    return { extracted: doubleQuoted[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'), foundField: true };
  }
  const singleQuoted = trimmed.match(/'?private_key'?\s*:\s*'((?:[^'\\]|\\.|[\r\n])*)'/i);
  if (singleQuoted && singleQuoted[1]) {
    return { extracted: singleQuoted[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\'), foundField: true };
  }
  return { extracted: trimmed, foundField: false };
}

function tryDecodeBase64Pem(value: string): string | null {
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(value)) return null;
  const compact = value.replace(/\s+/g, '');
  if (compact.length < 200 || !/^[A-Za-z0-9+/=]+$/.test(compact)) return null;
  try {
    const decoded = Buffer.from(compact, 'base64').toString('utf8');
    if (
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(decoded) &&
      /-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(decoded)
    ) {
      return decoded;
    }
  } catch {
    return null;
  }
  return null;
}

function canonicalizePemBlock(value: string): string {
  const match = value.match(/(-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----)([\s\S]*?)(-----END \2-----)/);
  if (!match) return value.trim();
  const header = match[1];
  const rawBody = match[3];
  const footer = match[4];
  const compactBody = rawBody.replace(/\s+/g, '');
  // Preserve unmodified if body contains unexpected non-base64 characters so validation reports pem_parse_failed
  if (!compactBody || !/^[A-Za-z0-9+/=]+$/.test(compactBody)) {
    return `${header}\n${rawBody.trim()}\n${footer}`;
  }
  const lines = compactBody.match(/.{1,64}/g) || [compactBody];
  return `${header}\n${lines.join('\n')}\n${footer}`;
}

function normalizePrivateKeyWithMeta(raw: string | undefined): {
  key: string;
  wasBase64Decoded: boolean;
  foundPrivateKeyField: boolean;
} {
  let value = stripOuterWrappers(raw || '');
  let foundPrivateKeyField = false;
  let wasBase64Decoded = false;

  if (!value) {
    return { key: '', wasBase64Decoded, foundPrivateKeyField };
  }

  // Handle full service account JSON or "private_key": "..." snippet
  const jsonExtract = extractPrivateKeyFromJsonLike(value);
  if (jsonExtract.foundField) {
    value = stripOuterWrappers(jsonExtract.extracted);
    foundPrivateKeyField = true;
  }

  // Unescape any literal \n / \\n / \r\n sequences while preserving real multiline PEMs
  value = unescapeNewlines(value);
  value = stripOuterWrappers(value);

  // Support single-line base64-encoded PEM if user encoded the entire .pem file
  const decodedPem = tryDecodeBase64Pem(value);
  if (decodedPem) {
    value = unescapeNewlines(decodedPem);
    wasBase64Decoded = true;
  }

  // Preserve full BEGIN/END PEM structure and re-wrap whitespace-flattened bodies to 64-char lines
  value = canonicalizePemBlock(value);

  return { key: value, wasBase64Decoded, foundPrivateKeyField };
}

function normalizePrivateKey(raw: string | undefined): string {
  return normalizePrivateKeyWithMeta(raw).key;
}

type PrivateKeyIssue =
  | 'empty'
  | 'placeholder_value'
  | 'looks_like_private_key_id'
  | 'looks_like_public_certificate'
  | 'looks_like_json_missing_private_key'
  | 'missing_end_footer'
  | 'missing_begin_header'
  | 'missing_pem_headers'
  | 'pem_parse_failed';

interface PrivateKeyDiagnostics {
  rawLengthCategory: 'empty' | 'short_under_100' | 'medium_100_to_800' | 'pem_range_800_to_4000' | 'large_over_4000';
  hasEscapedNewlines: boolean;
  hasActualNewlines: boolean;
  isQuoted: boolean;
  hasTrailingComma: boolean;
  looksLikeJsonObject: boolean;
  hasPrivateKeyJsonField: boolean;
  wasBase64Decoded: boolean;
  headerType: 'pkcs8' | 'rsa' | 'certificate' | 'none';
}

function getPrivateKeyIssueMessage(issue?: PrivateKeyIssue): string {
  switch (issue) {
    case 'empty':
      return 'FIREBASE_PRIVATE_KEY is empty or missing in Netlify Environment Variables.';
    case 'placeholder_value':
      return 'FIREBASE_PRIVATE_KEY still contains a placeholder value. Replace it with the real private_key from your Firebase service account JSON.';
    case 'looks_like_private_key_id':
      return 'FIREBASE_PRIVATE_KEY looks like a short key ID (such as private_key_id) instead of the full PEM private_key starting with -----BEGIN PRIVATE KEY-----.';
    case 'looks_like_public_certificate':
      return 'FIREBASE_PRIVATE_KEY contains a public CERTIFICATE instead of a PRIVATE KEY. Use the private_key field from your Firebase service account JSON.';
    case 'looks_like_json_missing_private_key':
      return 'FIREBASE_PRIVATE_KEY contains JSON that does not include a valid private_key field. Paste the exact private_key value from your Firebase service account JSON.';
    case 'missing_end_footer':
      return 'FIREBASE_PRIVATE_KEY contains the BEGIN PRIVATE KEY header but is missing the END PRIVATE KEY footer (the value appears truncated).';
    case 'missing_begin_header':
      return 'FIREBASE_PRIVATE_KEY contains the END PRIVATE KEY footer but is missing the BEGIN PRIVATE KEY header (the value appears truncated).';
    case 'missing_pem_headers':
      return 'FIREBASE_PRIVATE_KEY is missing the required -----BEGIN PRIVATE KEY----- and -----END PRIVATE KEY----- lines. Paste the complete private_key value from your Firebase service account JSON.';
    case 'pem_parse_failed':
      return 'FIREBASE_PRIVATE_KEY has BEGIN/END headers, but the key body could not be parsed as a valid PEM private key. Re-copy the exact private_key value from the Firebase service account JSON.';
    default:
      return 'FIREBASE_PRIVATE_KEY could not be parsed as a valid PEM private key. Paste the complete private_key value (including BEGIN/END lines) in Netlify Environment Variables and redeploy.';
  }
}

function inspectPrivateKeyFormat(raw: string | undefined): {
  present: boolean;
  hasBeginHeader: boolean;
  hasEndFooter: boolean;
  validPem: boolean;
  reason?: PrivateKeyIssue;
  diagnostics: PrivateKeyDiagnostics;
} {
  const rawStr = typeof raw === 'string' ? raw : '';
  const trimmedRaw = rawStr.replace(/^\uFEFF/, '').trim();
  const { key: normalized, wasBase64Decoded, foundPrivateKeyField } =
    normalizePrivateKeyWithMeta(rawStr);

  const rawLength = trimmedRaw.length;
  const rawLengthCategory: PrivateKeyDiagnostics['rawLengthCategory'] =
    rawLength === 0
      ? 'empty'
      : rawLength < 100
      ? 'short_under_100'
      : rawLength < 800
      ? 'medium_100_to_800'
      : rawLength <= 4000
      ? 'pem_range_800_to_4000'
      : 'large_over_4000';

  const looksLikeJsonObject = trimmedRaw.startsWith('{') || trimmedRaw.endsWith('}');
  const hasPrivateKeyJsonField = foundPrivateKeyField || /"private_key"\s*:/i.test(trimmedRaw);
  const headerType: PrivateKeyDiagnostics['headerType'] = /-----BEGIN CERTIFICATE-----/.test(normalized)
    ? 'certificate'
    : /-----BEGIN RSA PRIVATE KEY-----/.test(normalized)
    ? 'rsa'
    : /-----BEGIN PRIVATE KEY-----/.test(normalized)
    ? 'pkcs8'
    : 'none';

  const diagnostics: PrivateKeyDiagnostics = {
    rawLengthCategory,
    hasEscapedNewlines: /\\n|\\r/.test(trimmedRaw),
    hasActualNewlines: /\r|\n/.test(trimmedRaw),
    isQuoted:
      (trimmedRaw.startsWith('"') && (trimmedRaw.endsWith('"') || trimmedRaw.endsWith('",'))) ||
      (trimmedRaw.startsWith("'") && (trimmedRaw.endsWith("'") || trimmedRaw.endsWith("',"))),
    hasTrailingComma: trimmedRaw.endsWith(','),
    looksLikeJsonObject,
    hasPrivateKeyJsonField,
    wasBase64Decoded,
    headerType,
  };

  if (!normalized) {
    return {
      present: false,
      hasBeginHeader: false,
      hasEndFooter: false,
      validPem: false,
      reason: 'empty',
      diagnostics,
    };
  }

  const hasBeginHeader = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(normalized);
  const hasEndFooter = /-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(normalized);

  if (headerType === 'certificate' && !hasBeginHeader) {
    return {
      present: true,
      hasBeginHeader,
      hasEndFooter,
      validPem: false,
      reason: 'looks_like_public_certificate',
      diagnostics,
    };
  }
  if (/^(MY_|YOUR_|REPLACE_|PASTE_|EXAMPLE|PLACEHOLDER|<)/i.test(normalized) || normalized === '...') {
    return {
      present: true,
      hasBeginHeader,
      hasEndFooter,
      validPem: false,
      reason: 'placeholder_value',
      diagnostics,
    };
  }
  if (!hasBeginHeader && !hasEndFooter) {
    if (looksLikeJsonObject && !foundPrivateKeyField) {
      return {
        present: true,
        hasBeginHeader,
        hasEndFooter,
        validPem: false,
        reason: 'looks_like_json_missing_private_key',
        diagnostics,
      };
    }
    if (/^[a-f0-9]{32,64}$/i.test(normalized)) {
      return {
        present: true,
        hasBeginHeader,
        hasEndFooter,
        validPem: false,
        reason: 'looks_like_private_key_id',
        diagnostics,
      };
    }
    return {
      present: true,
      hasBeginHeader,
      hasEndFooter,
      validPem: false,
      reason: 'missing_pem_headers',
      diagnostics,
    };
  }
  if (hasBeginHeader && !hasEndFooter) {
    return {
      present: true,
      hasBeginHeader,
      hasEndFooter,
      validPem: false,
      reason: 'missing_end_footer',
      diagnostics,
    };
  }
  if (!hasBeginHeader && hasEndFooter) {
    return {
      present: true,
      hasBeginHeader,
      hasEndFooter,
      validPem: false,
      reason: 'missing_begin_header',
      diagnostics,
    };
  }

  try {
    crypto.createPrivateKey({ key: normalized, format: 'pem' });
    return { present: true, hasBeginHeader, hasEndFooter, validPem: true, diagnostics };
  } catch {
    return {
      present: true,
      hasBeginHeader,
      hasEndFooter,
      validPem: false,
      reason: 'pem_parse_failed',
      diagnostics,
    };
  }
}

function getServiceConfig(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  databaseId: string;
  ownerEmail: string;
} {
  return {
    projectId: cleanEnvValue(getServerEnv('FIREBASE_PROJECT_ID')),
    clientEmail: cleanEnvValue(getServerEnv('FIREBASE_CLIENT_EMAIL')),
    privateKey: normalizePrivateKey(getServerEnv('FIREBASE_PRIVATE_KEY')),
    databaseId: cleanEnvValue(getServerEnv('FIREBASE_DATABASE_ID')) || DEFAULT_DATABASE_ID,
    ownerEmail: (cleanEnvValue(getServerEnv('OWNER_ADMIN_EMAIL')) || DEFAULT_OWNER_EMAIL).toLowerCase(),
  };
}

function getMissingEnvVars(): string[] {
  const cfg = getServiceConfig();
  const missing: string[] = [];
  if (!cfg.projectId) missing.push('FIREBASE_PROJECT_ID');
  if (!cfg.clientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!cfg.privateKey) missing.push('FIREBASE_PRIVATE_KEY');
  return missing;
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

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4;
  const padded = padding === 0 ? normalized : normalized + '='.repeat(4 - padding);
  return Buffer.from(padded, 'base64');
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

class AdminApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function getGoogleCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < cachedCerts.expiresAt && Object.keys(cachedCerts.certs).length > 0) {
    return cachedCerts.certs;
  }
  const res = await fetchWithTimeout(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new AdminApiError(
      503,
      'AUTH_CERTS_UNAVAILABLE',
      'Could not load Firebase token verification certificates. Please try again.'
    );
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  cachedCerts = { certs, expiresAt: now + maxAgeMs };
  return certs;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<DecodedFirebaseToken> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AdminApiError(401, 'AUTH_INVALID_TOKEN', 'Invalid authentication token format.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    exp?: number;
    iat?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as typeof header;
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as typeof payload;
  } catch {
    throw new AdminApiError(401, 'AUTH_INVALID_TOKEN', 'Invalid authentication token payload.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    header.alg !== 'RS256' ||
    !header.kid ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}`
  ) {
    throw new AdminApiError(
      401,
      'AUTH_INVALID_TOKEN',
      'Invalid or expired authentication session. Please sign in again.'
    );
  }

  let certs = await getGoogleCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getGoogleCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new AdminApiError(
      401,
      'AUTH_INVALID_TOKEN',
      'Authentication token signing key could not be verified. Please sign in again.'
    );
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(certPem, base64UrlDecode(sigB64))) {
    throw new AdminApiError(
      401,
      'AUTH_INVALID_TOKEN',
      'Invalid authentication token signature. Please sign in again.'
    );
  }

  return {
    uid: payload.sub,
    email: (payload.email || '').trim().toLowerCase(),
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
  };
}

async function getGoogleAccessToken(cfg: {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}): Promise<string> {
  const keyHash = crypto
    .createHash('sha256')
    .update(`${cfg.projectId}|${cfg.clientEmail}|${cfg.privateKey}`)
    .digest('hex')
    .slice(0, 16);

  const nowMs = Date.now();
  if (cachedAccessToken && cachedAccessToken.cacheKey === keyHash && nowMs < cachedAccessToken.expiresAt - 60_000) {
    return cachedAccessToken.token;
  }

  const keyCheck = inspectPrivateKeyFormat(getServerEnv('FIREBASE_PRIVATE_KEY'));
  if (!keyCheck.validPem) {
    console.error('FIREBASE_PRIVATE_KEY validation failed:', {
      issue: keyCheck.reason || 'unknown',
      hasBeginHeader: keyCheck.hasBeginHeader,
      hasEndFooter: keyCheck.hasEndFooter,
      ...keyCheck.diagnostics,
    });
    throw new AdminApiError(
      503,
      'INVALID_PRIVATE_KEY',
      getPrivateKeyIssueMessage(keyCheck.reason)
    );
  }

  let privateKeyObj: crypto.KeyObject;
  try {
    privateKeyObj = crypto.createPrivateKey({ key: cfg.privateKey, format: 'pem' });
  } catch {
    console.error('FIREBASE_PRIVATE_KEY parse failed:', {
      issue: 'pem_parse_failed',
      ...keyCheck.diagnostics,
    });
    throw new AdminApiError(
      503,
      'INVALID_PRIVATE_KEY',
      getPrivateKeyIssueMessage('pem_parse_failed')
    );
  }

  const nowSec = Math.floor(nowMs / 1000);
  const jwtHeader = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const jwtClaim = base64UrlEncode(
    JSON.stringify({
      iss: cfg.clientEmail,
      scope: GOOGLE_SCOPES,
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${jwtHeader}.${jwtClaim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKeyObj));
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetchWithTimeout(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  const rawText = await tokenRes.text();
  let tokenData: { access_token?: string; expires_in?: number; error?: string; error_description?: string } = {};
  try {
    tokenData = rawText ? (JSON.parse(rawText) as typeof tokenData) : {};
  } catch {
    tokenData = {};
  }

  if (!tokenRes.ok || !tokenData.access_token) {
    console.error('Google OAuth token exchange failed:', {
      status: tokenRes.status,
      error: tokenData.error || 'unknown',
    });
    throw new AdminApiError(
      503,
      'SERVICE_ACCOUNT_AUTH_FAILED',
      'Could not authenticate Firebase Admin service account. Verify FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY match the same Google Cloud service account and redeploy.'
    );
  }

  const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 3600;
  cachedAccessToken = {
    cacheKey: keyHash,
    token: tokenData.access_token,
    expiresAt: nowMs + expiresInSec * 1000,
  };
  return tokenData.access_token;
}

type FirestoreValue = {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
  timestampValue?: string;
};

interface FirestoreDoc {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

function getStringField(doc: FirestoreDoc | null, name: string): string {
  const val = doc?.fields?.[name]?.stringValue;
  return typeof val === 'string' ? val.trim() : '';
}

function firestoreBaseUrl(projectId: string, databaseId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

function identityToolkitBaseUrl(projectId: string): string {
  return `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}`;
}

async function parseGoogleError(res: Response): Promise<{ status: number; code: string; message: string }> {
  const raw = await res.text();
  let message = '';
  let statusText = '';
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
    message = String(parsed.error?.message || '');
    statusText = String(parsed.error?.status || '');
  } catch {
    message = '';
  }
  return { status: res.status, code: statusText, message };
}

function mapFirestoreError(errInfo: { status: number; code: string; message: string }): AdminApiError {
  if (errInfo.status === 403 || errInfo.code === 'PERMISSION_DENIED') {
    return new AdminApiError(
      503,
      'IAM_PERMISSION_DENIED',
      'Firebase Admin service account does not have Firestore permission. Grant roles/datastore.user (and roles/firebaseauth.admin) in Google Cloud IAM.'
    );
  }
  if (errInfo.status === 404 && errInfo.message.toLowerCase().includes('database')) {
    return new AdminApiError(
      503,
      'DATABASE_NOT_FOUND',
      'Configured Firestore database ID was not found. Verify FIREBASE_DATABASE_ID in Netlify Environment Variables (expected ai-studio-256e093d-b19f-4aed-93a2-c424213bd7ba).'
    );
  }
  return new AdminApiError(
    500,
    errInfo.code || 'FIRESTORE_ERROR',
    'Could not access Firestore database on the server. Please check Netlify function logs for admin-reset-student-password.'
  );
}

async function firestoreGetDoc(
  accessToken: string,
  projectId: string,
  databaseId: string,
  docPath: string
): Promise<FirestoreDoc | null> {
  const res = await fetchWithTimeout(`${firestoreBaseUrl(projectId, databaseId)}/${docPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) {
    const info = await parseGoogleError(res);
    if (info.message.toLowerCase().includes('database')) {
      throw mapFirestoreError(info);
    }
    return null;
  }
  if (!res.ok) {
    throw mapFirestoreError(await parseGoogleError(res));
  }
  return (await res.json()) as FirestoreDoc;
}

async function firestoreQueryByStringField(
  accessToken: string,
  projectId: string,
  databaseId: string,
  collectionId: string,
  fieldPath: string,
  value: string
): Promise<FirestoreDoc | null> {
  const res = await fetchWithTimeout(`${firestoreBaseUrl(projectId, databaseId)}:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: { stringValue: value },
          },
        },
        limit: 1,
      },
    }),
  });
  if (!res.ok) {
    throw mapFirestoreError(await parseGoogleError(res));
  }
  const rows = (await res.json()) as Array<{ document?: FirestoreDoc }>;
  const first = Array.isArray(rows) ? rows.find((r) => Boolean(r.document?.name)) : undefined;
  return first?.document || null;
}

interface AuthUserRecord {
  localId: string;
  email?: string;
}

function mapAuthError(errInfo: { status: number; code: string; message: string }): AdminApiError {
  const msg = errInfo.message || '';
  if (
    errInfo.status === 403 ||
    msg.includes('INSUFFICIENT_PERMISSION') ||
    errInfo.code === 'PERMISSION_DENIED'
  ) {
    return new AdminApiError(
      503,
      'IAM_PERMISSION_DENIED',
      'Firebase Admin service account does not have Firebase Authentication permission. Grant roles/firebaseauth.admin in Google Cloud IAM.'
    );
  }
  if (msg.includes('USER_NOT_FOUND')) {
    return new AdminApiError(
      404,
      'AUTH_USER_NOT_FOUND',
      'No matching Firebase Authentication account was found for this student.'
    );
  }
  if (msg.includes('WEAK_PASSWORD') || msg.includes('INVALID_PASSWORD')) {
    return new AdminApiError(
      400,
      'INVALID_PASSWORD',
      'The password does not meet Firebase Authentication security requirements.'
    );
  }
  return new AdminApiError(
    500,
    errInfo.code || 'AUTH_API_ERROR',
    'Could not update the student password in Firebase Authentication. Check Netlify function logs.'
  );
}

async function authLookupUser(
  accessToken: string,
  projectId: string,
  query: { localId?: string; email?: string }
): Promise<AuthUserRecord | null> {
  const body = query.localId
    ? { localId: [query.localId] }
    : { email: [query.email || ''] };

  const res = await fetchWithTimeout(`${identityToolkitBaseUrl(projectId)}/accounts:lookup`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw mapAuthError(await parseGoogleError(res));
  }
  const data = (await res.json()) as { users?: AuthUserRecord[] };
  return data.users?.[0] || null;
}

async function authUpdatePasswordAndRevoke(
  accessToken: string,
  projectId: string,
  uid: string,
  newPassword: string
): Promise<void> {
  const validSince = String(Math.floor(Date.now() / 1000));
  const res = await fetchWithTimeout(`${identityToolkitBaseUrl(projectId)}/accounts:update`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      localId: uid,
      password: newPassword,
      validSince,
      returnSecureToken: false,
    }),
  });
  if (!res.ok) {
    throw mapAuthError(await parseGoogleError(res));
  }
}

async function firestoreCommitPasswordResetAudit(params: {
  accessToken: string;
  projectId: string;
  databaseId: string;
  studentDocName: string;
  studentId: string;
  studentFullName: string;
  targetUid: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
}): Promise<void> {
  const logId = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const logDocName = `projects/${params.projectId}/databases/${params.databaseId}/documents/staffAuditLogs/${logId}`;

  const res = await fetchWithTimeout(`${firestoreBaseUrl(params.projectId, params.databaseId)}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: params.studentDocName,
            fields: {
              authUid: { stringValue: params.targetUid },
              mustChangePassword: { booleanValue: false },
              passwordResetBy: { stringValue: params.actorUid },
            },
          },
          updateMask: {
            fieldPaths: ['authUid', 'mustChangePassword', 'passwordResetBy'],
          },
          updateTransforms: [
            { fieldPath: 'passwordResetAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: true },
        },
        {
          update: {
            name: logDocName,
            fields: {
              actorUid: { stringValue: params.actorUid },
              actorEmail: { stringValue: params.actorEmail.slice(0, 160) },
              actorName: { stringValue: params.actorName.slice(0, 120) },
              actorRole: { stringValue: 'owner' },
              action: { stringValue: 'student_password_changed' },
              targetType: { stringValue: 'students' },
              targetId: { stringValue: params.studentId },
              details: {
                stringValue: `Updated Firebase Auth password for ${params.studentFullName} (${params.studentId}) by ${params.actorName}.`,
              },
            },
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
      ],
    }),
  });
  if (!res.ok) {
    throw mapFirestoreError(await parseGoogleError(res));
  }
}

function formatError(err: unknown): { status: number; code: string; message: string } {
  if (err instanceof AdminApiError) {
    return { status: err.status, code: err.code, message: err.message };
  }
  const anyErr = err as { name?: string; code?: string };
  if (anyErr?.name === 'AbortError') {
    return {
      status: 504,
      code: 'UPSTREAM_TIMEOUT',
      message: 'Google Firebase backend timed out while processing the request. Please try again.',
    };
  }
  return {
    status: 500,
    code: anyErr?.code || 'SERVER_ERROR',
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

  const missing = getMissingEnvVars();
  const cfg = getServiceConfig();
  const keyCheck = inspectPrivateKeyFormat(getServerEnv('FIREBASE_PRIVATE_KEY'));

  // Safe unauthenticated GET health-check (never exposes credentials, emails, project IDs, or keys)
  if (isHealthCheck) {
    if (missing.length > 0 || !keyCheck.validPem) {
      console.warn('Password reset function health diagnostic:', {
        missing,
        privateKeyFormatOk: keyCheck.validPem,
        privateKeyIssue: keyCheck.reason || null,
        privateKeyDiagnostics: keyCheck.diagnostics,
        netlifyContext: getServerEnv('CONTEXT') || 'unknown',
        ...getEnvRuntimeAvailability(),
      });
    }
    const status =
      missing.length > 0 ? 'missing_env' : !keyCheck.validPem ? 'invalid_private_key' : 'ready';
    return jsonResponse(req, 200, {
      ok: true,
      function: 'admin-reset-student-password',
      runtime: 'netlify-functions-v2',
      mode: 'rest-service-account',
      dependencies: 'node-builtin-only',
      nodeVersion: typeof process !== 'undefined' ? process.version : 'unknown',
      configured: status === 'ready',
      status,
      missingEnv: missing,
      privateKeyFormatOk: keyCheck.validPem,
      ...(keyCheck.reason ? { privateKeyIssue: keyCheck.reason } : {}),
      ...(!keyCheck.validPem ? { privateKeyDiagnostics: keyCheck.diagnostics } : {}),
      message:
        status === 'ready'
          ? 'Function is running and required Firebase Admin environment variables are valid.'
          : status === 'missing_env'
          ? `Function is running, but missing Netlify server environment variable(s): ${missing.join(', ')}.`
          : getPrivateKeyIssueMessage(keyCheck.reason),
      timestamp: new Date().toISOString(),
    });
  }

  if (missing.length > 0) {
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
        message: `Missing Netlify server environment variable(s): ${missing.join(', ')}.`,
      });
    }
    return jsonResponse(req, 503, {
      code: 'ADMIN_NOT_CONFIGURED',
      missingEnv: missing,
      error: `Firebase Admin SDK is missing server environment variable(s): ${missing.join(', ')}. In Netlify Environment Variables, ensure they have "Functions" scope and "Production" context enabled, then redeploy.`,
    });
  }

  // Verify Owner/Super Admin Firebase ID token
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse(req, 401, {
      error: 'Authentication required. Please sign in as the Owner/Super Admin.',
    });
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return jsonResponse(req, 401, { error: 'Missing authentication token.' });
  }

  let caller: DecodedFirebaseToken;
  try {
    caller = await verifyFirebaseIdToken(idToken, cfg.projectId);
  } catch (err) {
    const formatted = formatError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }

  if (!caller.emailVerified || !caller.email || caller.email !== cfg.ownerEmail) {
    return jsonResponse(req, 403, {
      error: 'Forbidden: Only the verified Owner/Super Admin can manage student passwords.',
    });
  }

  let accessToken: string;
  try {
    accessToken = await getGoogleAccessToken(cfg);
  } catch (err) {
    console.error('Service account auth error:', (err as { code?: string })?.code || 'auth_failed');
    const formatted = formatError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }

  // Owner-only backend readiness check
  if (req.method === 'GET') {
    try {
      await firestoreGetDoc(accessToken, cfg.projectId, cfg.databaseId, 'publicInfo/institute');
      return jsonResponse(req, 200, {
        configured: true,
        mode: 'service_account',
      });
    } catch (err) {
      console.error('Admin status check error:', (err as { code?: string })?.code || 'status_failed');
      const formatted = formatError(err);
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
    // Look up student strictly in Firestore (never trust a client-supplied UID alone)
    let studentDoc = await firestoreGetDoc(
      accessToken,
      cfg.projectId,
      cfg.databaseId,
      `students/${encodeURIComponent(rawStudentId)}`
    );
    if (!studentDoc) {
      studentDoc = await firestoreQueryByStringField(
        accessToken,
        cfg.projectId,
        cfg.databaseId,
        'students',
        'studentId',
        rawStudentId
      );
    }

    if (!studentDoc) {
      return jsonResponse(req, 404, { error: `Student record "${rawStudentId}" was not found.` });
    }

    let targetUid = getStringField(studentDoc, 'authUid');
    const studentEmail = (
      getStringField(studentDoc, 'loginEmail') || getStringField(studentDoc, 'email')
    ).toLowerCase();

    if (requestedAuthUid && targetUid && requestedAuthUid !== targetUid) {
      return jsonResponse(req, 400, {
        error: 'Student Firebase UID mismatch. Please refresh the student list and try again.',
      });
    }

    if (!targetUid && studentEmail) {
      const lookedUp = await authLookupUser(accessToken, cfg.projectId, { email: studentEmail });
      if (lookedUp?.localId) {
        targetUid = lookedUp.localId;
      }
    }

    if (!targetUid) {
      return jsonResponse(req, 400, {
        error: 'This student does not have a linked Firebase Authentication account UID.',
      });
    }

    // Protect Owner/Super Admin and Staff accounts from being overwritten here
    if (targetUid === caller.uid) {
      return jsonResponse(req, 403, {
        error: 'Cannot change the Owner/Super Admin password through student password management.',
      });
    }

    const targetUser = await authLookupUser(accessToken, cfg.projectId, { localId: targetUid });
    if (!targetUser) {
      return jsonResponse(req, 404, {
        code: 'AUTH_USER_NOT_FOUND',
        error: 'No matching Firebase Authentication account was found for this student.',
      });
    }

    const targetEmail = (targetUser.email || '').trim().toLowerCase();
    if (targetEmail && targetEmail === cfg.ownerEmail) {
      return jsonResponse(req, 403, {
        error: 'Cannot change the Owner/Super Admin password through student password management.',
      });
    }

    if (targetEmail) {
      const staffDoc = await firestoreQueryByStringField(
        accessToken,
        cfg.projectId,
        cfg.databaseId,
        'staff',
        'email',
        targetEmail
      );
      if (staffDoc) {
        return jsonResponse(req, 403, {
          error: 'Cannot change a staff member password through student password management.',
        });
      }
    }

    // Update the actual student password in Firebase Auth and revoke old refresh tokens
    await authUpdatePasswordAndRevoke(accessToken, cfg.projectId, targetUid, trimmedPassword);

    const studentFullName = (getStringField(studentDoc, 'fullName') || rawStudentId).slice(0, 120);
    const actorName = (caller.name || caller.email).slice(0, 120);

    // Update metadata and record audit log atomically WITHOUT ever storing the password
    await firestoreCommitPasswordResetAudit({
      accessToken,
      projectId: cfg.projectId,
      databaseId: cfg.databaseId,
      studentDocName: studentDoc.name,
      studentId: rawStudentId,
      studentFullName,
      targetUid,
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorName,
    });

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
    const formatted = formatError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }
}

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleRequest(req, context);
  } catch (err) {
    console.error('Unhandled password function error:', (err as { code?: string })?.code || 'unexpected_error');
    const formatted = formatError(err);
    return jsonResponse(req, formatted.status, { code: formatted.code, error: formatted.message });
  }
};
