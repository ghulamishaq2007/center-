import type { Context } from '@netlify/functions';
import { GoogleGenAI } from '@google/genai';

const MAX_STUDENT_PHOTO_VERIFY_BYTES = 5 * 1024 * 1024;
const MAX_MULTIPART_BODY_BYTES = MAX_STUDENT_PHOTO_VERIFY_BYTES + 256 * 1024;
const PHOTO_VERIFY_WINDOW_MS = 10 * 60 * 1000;
const PHOTO_VERIFY_MAX_PER_WINDOW = 40;
const GEMINI_TIMEOUT_MS = 24_000;

const photoVerifyBuckets = new Map<string, number[]>();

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
    base['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    base['Access-Control-Allow-Headers'] = 'Content-Type, Accept';
  }
  return base;
}

function jsonResponse(
  req: Request,
  status: number,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      ...(extraHeaders || {}),
    },
  });
}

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

// Strict magic-byte validation for actual JPG and PNG image content
function detectImageType(buffer: Uint8Array): { ext: '.jpg' | '.png'; mime: 'image/jpeg' | 'image/png' } | null {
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
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  return null;
}

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = cleanEnvValue(getServerEnv('GEMINI_API_KEY'));
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedGeminiKey = apiKey;
  }
  return cachedGeminiClient;
}

const PHOTO_VERIFICATION_SCHEMA = {
  type: 'object',
  properties: {
    hasHumanFace: {
      type: 'boolean',
      description:
        'True only if a real live human face is clearly present (not a drawing, cartoon, doll, statue, bed, product, wallpaper, animal, or blank image).',
    },
    faceCount: {
      type: 'integer',
      description: 'Exact number of distinct human faces visible in the photograph.',
    },
    isNonFaceScene: {
      type: 'boolean',
      description:
        'True if the photo mainly shows a bed, bedroom, room, furniture, product, food, wallpaper, landscape, animal, screenshot, document, or non-portrait object.',
    },
    isFrontFacing: {
      type: 'boolean',
      description:
        'True only if the face is looking straight toward the camera (not a side profile, not heavily turned left/right or tilted up/down).',
    },
    isCompleteFaceVisible: {
      type: 'boolean',
      description:
        'True only if the full face from forehead/eyebrows down through both cheeks, nose, mouth, and chin is completely inside the frame and not cropped.',
    },
    eyesVisible: {
      type: 'boolean',
      description:
        'True only if BOTH eyes are clearly visible and uncovered (no sunglasses, dark tinted glasses, hands, fingers, hair, eye mask, or glare blocking either eye).',
    },
    noseVisible: {
      type: 'boolean',
      description:
        'True only if the entire nose (bridge, tip, and nostrils area) is clearly visible and uncovered by any hand, fingers, mask, scarf, dupatta, sleeve, phone, or object.',
    },
    mouthVisible: {
      type: 'boolean',
      description:
        'True only if the mouth and lips are clearly visible and uncovered by any hand, fingers, face mask, scarf, dupatta, collar, microphone, phone, or object.',
    },
    chinVisible: {
      type: 'boolean',
      description: 'True only if the chin and jawline are clearly visible and uncovered and not cropped out.',
    },
    handCoveringFace: {
      type: 'boolean',
      description:
        'True if any hand, fingers, wrist, or arm touches, crosses, blocks, or covers the eyes, nose, mouth, lips, cheeks, or chin.',
    },
    hasMaskOrScarf: {
      type: 'boolean',
      description:
        'True if a surgical mask, cloth face mask, N95, niqab, scarf, dupatta, bandana, muffler, or collar covers any part of the nose, mouth, or chin.',
    },
    hasSunglasses: {
      type: 'boolean',
      description:
        'True if the person is wearing sunglasses, dark shades, or heavily tinted/reflective glasses hiding the eyes.',
    },
    isBlurred: {
      type: 'boolean',
      description:
        'True if the face is heavily blurred, out of focus, pixelated, or shows strong motion blur making facial details unclear.',
    },
    detectedIssues: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Short snake_case issue tags for every problem found (e.g., hand_covering_nose, hand_covering_mouth, face_mask, sunglasses, scarf_covering_face, side_profile, partial_face, blurred_face, no_human_face, multiple_faces, bed_or_object_photo, product_image, wallpaper_or_landscape). Empty array if none.',
    },
    occludingObject: {
      type: 'string',
      description:
        'Brief name of any object covering the face (e.g., "hand", "face mask", "sunglasses", "scarf", "phone") or "none".',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Confidence in the full-face visibility decision. Use "high" only when unambiguously clear.',
    },
    reason: {
      type: 'string',
      description:
        'One concise plain-English sentence telling the student what was detected and how to fix it (or confirming full face visibility). Never claim identity verification.',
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
    reasons.push(
      `Multiple faces (${faceCount}) detected. Please upload a solo photograph showing only the student.`
    );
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
    if (
      hiddenFeatures.length > 0 &&
      !raw.handCoveringFace &&
      !raw.hasMaskOrScarf &&
      !raw.hasSunglasses
    ) {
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

  if (reasons.length > 0) {
    const uniqueReasons = Array.from(new Set(reasons));
    const combined =
      uniqueReasons.join(' ') +
      (raw.occludingObject &&
      raw.occludingObject.toLowerCase() !== 'none' &&
      !uniqueReasons.join(' ').toLowerCase().includes(raw.occludingObject.toLowerCase())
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

function getClientIp(req: Request, context?: Context): string {
  const nfIp = context && typeof context.ip === 'string' ? context.ip.trim() : '';
  if (nfIp) return nfIp;
  const headerIp =
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for') ||
    'unknown';
  return headerIp.split(',')[0].trim() || 'unknown';
}

function extractGeminiErrorCode(err: unknown): { status: number; code: string; message: string } {
  const anyErr = err as { status?: number; code?: string | number; message?: string };
  const statusNum = Number(anyErr?.status || 0);
  const msg = String(anyErr?.message || '');

  if (msg.includes('VERIFIER_TIMEOUT')) {
    return {
      status: 503,
      code: 'VERIFIER_UNAVAILABLE',
      message:
        'The photo verification service took too long to respond. Please wait a moment and try again.',
    };
  }
  if (statusNum === 429 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      code: 'VERIFIER_RATE_LIMITED',
      message:
        'The photo verification service is busy right now. Please wait a minute and try uploading your photo again.',
    };
  }
  if (
    statusNum === 401 ||
    statusNum === 403 ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API key not valid') ||
    msg.includes('PERMISSION_DENIED')
  ) {
    return {
      status: 503,
      code: 'VERIFIER_NOT_CONFIGURED',
      message:
        'Photo verification backend could not authenticate with the verification service. Please verify GEMINI_API_KEY in Netlify Environment Variables and redeploy.',
    };
  }
  return {
    status: 503,
    code: 'VERIFIER_UNAVAILABLE',
    message:
      'The photo verification service is temporarily unavailable. Please wait a moment and try again.',
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('VERIFIER_TIMEOUT')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function handleRequest(req: Request, context?: Context): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req, false) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      req,
      405,
      {
        code: 'METHOD_NOT_ALLOWED',
        error: 'Method not allowed. Use POST /api/verify-student-photo.',
      },
      { Allow: 'POST, OPTIONS' }
    );
  }

  const clientIp = getClientIp(req, context);
  if (!checkPhotoVerifyRateLimit(clientIp)) {
    return jsonResponse(req, 429, {
      code: 'RATE_LIMITED',
      error: 'Too many photo verification attempts. Please wait a few minutes and try again.',
    });
  }

  const contentType = (req.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    return jsonResponse(req, 400, {
      code: 'INVALID_CONTENT_TYPE',
      error: 'Student photograph must be uploaded as multipart/form-data.',
    });
  }

  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BODY_BYTES) {
      return jsonResponse(req, 413, {
        code: 'FILE_TOO_LARGE',
        error: 'Student photograph exceeds the allowed size limit (max 5 MB).',
      });
    }
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonResponse(req, 400, {
      code: 'INVALID_MULTIPART',
      error: 'Invalid photograph upload request.',
    });
  }

  const photoEntry = formData.get('photo');
  if (
    !photoEntry ||
    typeof photoEntry === 'string' ||
    typeof (photoEntry as Blob).arrayBuffer !== 'function'
  ) {
    return jsonResponse(req, 400, {
      code: 'MISSING_PHOTO',
      error: 'Please upload a valid JPG, JPEG, or PNG student photograph in the "photo" field.',
    });
  }

  const photoBlob = photoEntry as Blob;
  if (photoBlob.size === 0) {
    return jsonResponse(req, 400, {
      code: 'EMPTY_PHOTO',
      error: 'Please upload a valid non-empty JPG, JPEG, or PNG student photograph.',
    });
  }

  if (photoBlob.size > MAX_STUDENT_PHOTO_VERIFY_BYTES) {
    return jsonResponse(req, 413, {
      code: 'FILE_TOO_LARGE',
      error: 'Image size must be 5 MB or smaller.',
    });
  }

  const bytes = new Uint8Array(await photoBlob.arrayBuffer());
  if (bytes.length === 0) {
    return jsonResponse(req, 400, {
      code: 'EMPTY_PHOTO',
      error: 'Please upload a valid non-empty JPG, JPEG, or PNG student photograph.',
    });
  }
  if (bytes.length > MAX_STUDENT_PHOTO_VERIFY_BYTES) {
    return jsonResponse(req, 413, {
      code: 'FILE_TOO_LARGE',
      error: 'Image size must be 5 MB or smaller.',
    });
  }

  // Strict magic-byte validation prevents renamed non-image files from bypassing checks
  const detected = detectImageType(bytes);
  if (!detected) {
    return jsonResponse(req, 400, {
      code: 'INVALID_IMAGE_TYPE',
      error: 'Only valid JPG, JPEG, and PNG image files are accepted.',
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    console.warn('Photo verification aborted: GEMINI_API_KEY is not configured in Netlify env.');
    return jsonResponse(req, 503, {
      code: 'VERIFIER_NOT_CONFIGURED',
      error:
        'Photo verification backend is not configured (missing GEMINI_API_KEY environment variable). In Netlify Environment Variables, add GEMINI_API_KEY with Functions scope and Production context, then redeploy.',
    });
  }

  try {
    const base64Data = Buffer.from(bytes).toString('base64');
    const interaction = await withTimeout(
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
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
      }),
      GEMINI_TIMEOUT_MS
    );

    const rawText = (interaction.output_text || '').trim();
    if (!rawText) {
      throw new Error('Empty verification response');
    }
    const cleanedJson = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleanedJson) as RawOcclusionVerdict;
    const verdict = buildStrictPhotoVerdict(parsed);
    return jsonResponse(req, 200, verdict);
  } catch (verifyErr) {
    // Log error type/status only — never log image bytes or API keys
    const anyErr = verifyErr as { status?: number; code?: string | number; message?: string };
    console.error('Photo occlusion verification error:', {
      status: anyErr?.status || null,
      code: anyErr?.code || null,
      reason: anyErr?.message === 'VERIFIER_TIMEOUT' ? 'timeout' : 'upstream_error',
    });
    const formatted = extractGeminiErrorCode(verifyErr);
    return jsonResponse(req, formatted.status, {
      code: formatted.code,
      error: formatted.message,
    });
  }
}

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await handleRequest(req, context);
  } catch (err) {
    console.error('Unhandled verify-student-photo error:', (err as { code?: string })?.code || 'unexpected');
    return jsonResponse(req, 503, {
      code: 'VERIFIER_UNAVAILABLE',
      error: 'The photo verification service is temporarily unavailable. Please try again.',
    });
  }
};
