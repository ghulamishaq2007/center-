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

// Load Firebase projectId safely from provisioned config
let FIREBASE_PROJECT_ID = '';
try {
  const cfgRaw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  const cfg = JSON.parse(cfgRaw) as { projectId?: string };
  FIREBASE_PROJECT_ID = cfg.projectId || '';
} catch {
  FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';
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

interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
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
