import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type { PhotoVerificationStatus } from './types';

export const MAX_STUDENT_PHOTO_BYTES = 5 * 1024 * 1024;
export const ALLOWED_STUDENT_PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png'];
export const ALLOWED_STUDENT_PHOTO_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png'];

const MEDIAPIPE_WASM_BASE = '/mediapipe/wasm';
const FACE_LANDMARKER_MODEL_URL = '/mediapipe/models/face_landmarker.task';
const HAND_LANDMARKER_MODEL_URL = '/mediapipe/models/hand_landmarker.task';

// Key MediaPipe 478-landmark indices for full-face visibility geometry
const FACE_KEY_INDICES = {
  forehead: 10,
  chin: 152,
  leftCheek: 234,
  rightCheek: 454,
  leftEyeOuter: 33,
  leftEyeInner: 133,
  rightEyeInner: 362,
  rightEyeOuter: 263,
  noseTip: 1,
  noseBridge: 6,
  noseLeft: 98,
  noseRight: 327,
  mouthLeft: 61,
  mouthRight: 291,
  upperLip: 13,
  lowerLip: 14,
};

export type PhotoCheckFlag =
  | 'face_missing'
  | 'multiple_faces'
  | 'low_face_confidence'
  | 'face_too_small'
  | 'face_cropped'
  | 'face_off_center'
  | 'side_profile'
  | 'hand_covering_face'
  | 'mask_or_scarf'
  | 'sunglasses'
  | 'eyes_not_visible'
  | 'nose_not_visible'
  | 'mouth_not_visible'
  | 'chin_not_visible'
  | 'excessive_blur'
  | 'mild_blur'
  | 'low_resolution'
  | 'too_dark'
  | 'too_bright'
  | 'possible_occlusion'
  | 'detector_unavailable'
  | 'manual_review_recommended';

export interface BackendPhotoVerdict {
  passed: boolean;
  status: Extract<PhotoVerificationStatus, 'pending_review' | 'flagged' | 'rejected'>;
  decision: 'passed' | 'manual_review' | 'rejected';
  flags: string[];
  rejectionReason?: string;
  warnings: string[];
  summary: string;
  faceCount: number;
  confidence: 'high' | 'medium' | 'low';
  backendChecked: true;
}

export interface PhotoVerificationCheckResult {
  /**
   * True ONLY when full-face visibility checks passed (no missing face, no hand/mask/scarf/sunglasses
   * covering eyes/nose/mouth/chin, front-facing, sharp, solo human face).
   * Form submission must be blocked when false.
   */
  passed: boolean;
  status: Extract<PhotoVerificationStatus, 'pending_review' | 'flagged' | 'rejected'>;
  rejectionReason?: string;
  flags: PhotoCheckFlag[];
  flagCodes: string; // comma-separated, max 240 chars for Firestore
  summary: string; // max 400 chars for Firestore
  warnings: string[];
  width: number;
  height: number;
  blurScore: number;
  brightnessScore: number;
  faceCount: number; // -1 when face detector failed to initialize
  confidenceScore: number; // 0..1
  faceDetectorAvailable: boolean;
  backendVerified: boolean;
}

export const PHOTO_FLAG_LABELS: Record<string, string> = {
  face_missing: 'No human face detected',
  multiple_faces: 'Multiple faces detected',
  low_face_confidence: 'Face is unclear or obscured',
  face_too_small: 'Face appears too far or small',
  face_cropped: 'Partial or cropped face',
  face_off_center: 'Face is off-center',
  side_profile: 'Side profile / head turned',
  hand_covering_face: 'Hand covering face',
  mask_or_scarf: 'Mask or scarf covering face',
  sunglasses: 'Sunglasses or dark eyewear',
  eyes_not_visible: 'Both eyes not clearly visible',
  nose_not_visible: 'Nose not clearly visible',
  mouth_not_visible: 'Mouth not clearly visible',
  chin_not_visible: 'Chin not clearly visible',
  excessive_blur: 'Photo is too blurry',
  mild_blur: 'Photo is slightly soft',
  low_resolution: 'Low image resolution',
  too_dark: 'Photo is too dark / low light',
  too_bright: 'Photo is overexposed / too bright',
  possible_occlusion: 'Face may be partially covered',
  detector_unavailable: 'Face verification unavailable',
  manual_review_recommended: 'Manual admin review required',
};

let faceLandmarkerPromise: Promise<FaceLandmarker> | null = null;
let handLandmarkerPromise: Promise<HandLandmarker> | null = null;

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

function resolveVerifyEndpoint(): string {
  const path = '/api/verify-student-photo';
  if (typeof window !== 'undefined' && isNetlifyHost(window.location.hostname)) {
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
      if (parsed.origin === window.location.origin) {
        return path;
      }
      if (isAiStudioPreviewHost(parsed.hostname)) {
        return path;
      }
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${path}`;
  } catch {
    return path;
  }
}

async function getFaceLandmarker(): Promise<FaceLandmarker> {
  if (!faceLandmarkerPromise) {
    faceLandmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);
      return FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: FACE_LANDMARKER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        numFaces: 3,
        minFaceDetectionConfidence: 0.65,
        minFacePresenceConfidence: 0.65,
        minTrackingConfidence: 0.65,
        outputFacialTransformationMatrixes: true,
        outputFaceBlendshapes: false,
      });
    })().catch((err) => {
      faceLandmarkerPromise = null;
      throw err;
    });
  }
  return faceLandmarkerPromise;
}

async function getHandLandmarker(): Promise<HandLandmarker> {
  if (!handLandmarkerPromise) {
    handLandmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);
      return HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
    })().catch((err) => {
      handLandmarkerPromise = null;
      throw err;
    });
  }
  return handLandmarkerPromise;
}

export function validateStudentPhotoFile(file: File): string | null {
  if (!file || file.size === 0) {
    return 'Please select a valid photograph.';
  }
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeLower = (file.type || '').toLowerCase();
  const validType =
    ALLOWED_STUDENT_PHOTO_EXTENSIONS.includes(ext) &&
    (!typeLower || ALLOWED_STUDENT_PHOTO_MIME_TYPES.includes(typeLower));
  if (!validType) {
    return 'Only JPG, JPEG, and PNG images are allowed.';
  }
  if (file.size > MAX_STUDENT_PHOTO_BYTES) {
    return 'Image size must be 5 MB or smaller.';
  }
  return null;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new Error('Could not decode the selected image file. Please try another JPG or PNG photo.')
      );
    };
    img.src = objectUrl;
  });
}

function renderNormalizedCanvas(img: HTMLImageElement, maxDim = 768): HTMLCanvasElement {
  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const width = Math.max(32, Math.round(natW * scale));
  const height = Math.max(32, Math.round(natH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.drawImage(img, 0, 0, width, height);
  }
  return canvas;
}

function computeSharpnessAndBrightness(
  canvas: HTMLCanvasElement,
  region?: { x: number; y: number; width: number; height: number }
): {
  blurScore: number;
  brightnessScore: number;
} {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { blurScore: 0, brightnessScore: 0 };
  }

  const rx = region ? Math.max(0, Math.floor(region.x)) : 0;
  const ry = region ? Math.max(0, Math.floor(region.y)) : 0;
  const rw = region
    ? Math.max(12, Math.min(canvas.width - rx, Math.ceil(region.width)))
    : canvas.width;
  const rh = region
    ? Math.max(12, Math.min(canvas.height - ry, Math.ceil(region.height)))
    : canvas.height;

  const sampleScale = Math.min(1, 220 / Math.max(rw, rh));
  const sw = Math.max(12, Math.round(rw * sampleScale));
  const sh = Math.max(12, Math.round(rh * sampleScale));

  const temp = document.createElement('canvas');
  temp.width = sw;
  temp.height = sh;
  const tctx = temp.getContext('2d', { willReadFrequently: true });
  if (!tctx) {
    return { blurScore: 0, brightnessScore: 0 };
  }
  tctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, sw, sh);

  const { data } = tctx.getImageData(0, 0, sw, sh);
  const gray = new Float32Array(sw * sh);
  let sumLum = 0;
  for (let i = 0; i < sw * sh; i += 1) {
    const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    gray[i] = lum;
    sumLum += lum;
  }
  const brightnessScore = sumLum / (sw * sh);

  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < sh - 1; y += 1) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x += 1) {
      const idx = row + x;
      const lap =
        gray[idx - sw] + gray[idx + sw] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count += 1;
    }
  }
  if (count === 0) {
    return { blurScore: 0, brightnessScore: Math.round(brightnessScore) };
  }
  const mean = lapSum / count;
  const variance = Math.max(0, lapSqSum / count - mean * mean);
  return {
    blurScore: Math.round(variance),
    brightnessScore: Math.round(brightnessScore),
  };
}

function getLandmarkBounds(landmarks: NormalizedLandmark[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
} {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const pt of landmarks) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function estimateHeadPoseDegrees(matrixData?: Float32Array | number[]): {
  yaw: number;
  pitch: number;
  roll: number;
} | null {
  if (!matrixData || matrixData.length < 16) return null;
  // Column-major 4x4 transformation matrix from MediaPipe FaceLandmarker
  const m00 = matrixData[0];
  const m10 = matrixData[1];
  const m20 = matrixData[2];
  const m21 = matrixData[6];
  const m22 = matrixData[10];

  const sy = Math.sqrt(m00 * m00 + m10 * m10);
  const toDeg = 180 / Math.PI;
  if (sy < 1e-6) {
    return {
      yaw: Math.atan2(-m20, sy) * toDeg,
      pitch: Math.atan2(m21, m22) * toDeg,
      roll: 0,
    };
  }
  return {
    yaw: Math.atan2(-m20, sy) * toDeg,
    pitch: Math.atan2(m21, m22) * toDeg,
    roll: Math.atan2(m10, m00) * toDeg,
  };
}

/**
 * Checks whether ANY detected hand landmark overlaps the face bounding box or core facial features
 * (eyes, nose, mouth, chin). Catches hands resting over the nose/mouth even when FaceLandmarker
 * interpolates landmarks behind the hand!
 */
function detectHandCoveringFace(
  hands: NormalizedLandmark[][],
  faceLandmarks: NormalizedLandmark[]
): string[] {
  if (!hands.length || !faceLandmarks.length) return [];
  const fb = getLandmarkBounds(faceLandmarks);
  const padX = fb.width * 0.04;
  const padY = fb.height * 0.04;

  const nosePt = faceLandmarks[FACE_KEY_INDICES.noseTip];
  const upperLip = faceLandmarks[FACE_KEY_INDICES.upperLip];
  const lowerLip = faceLandmarks[FACE_KEY_INDICES.lowerLip];
  const chinPt = faceLandmarks[FACE_KEY_INDICES.chin];
  const leftEye = faceLandmarks[FACE_KEY_INDICES.leftEyeOuter];
  const rightEye = faceLandmarks[FACE_KEY_INDICES.rightEyeOuter];

  const hitParts = new Set<string>();
  for (const hand of hands) {
    for (const pt of hand) {
      const insideFaceBox =
        pt.x >= fb.minX - padX &&
        pt.x <= fb.maxX + padX &&
        pt.y >= fb.minY - padY &&
        pt.y <= fb.maxY + padY;
      if (!insideFaceBox) continue;

      if (leftEye && rightEye) {
        const eyeTop = Math.min(leftEye.y, rightEye.y) - fb.height * 0.1;
        const eyeBottom = Math.max(leftEye.y, rightEye.y) + fb.height * 0.1;
        if (pt.y >= eyeTop && pt.y <= eyeBottom) {
          hitParts.add('eyes');
        }
      }
      if (nosePt) {
        const noseTop = nosePt.y - fb.height * 0.16;
        const noseBottom = nosePt.y + fb.height * 0.08;
        const noseLeft = nosePt.x - fb.width * 0.22;
        const noseRight = nosePt.x + fb.width * 0.22;
        if (pt.x >= noseLeft && pt.x <= noseRight && pt.y >= noseTop && pt.y <= noseBottom) {
          hitParts.add('nose');
        }
      }
      if (upperLip && lowerLip) {
        const mouthCenterY = (upperLip.y + lowerLip.y) / 2;
        const mouthTop = mouthCenterY - fb.height * 0.1;
        const mouthBottom = mouthCenterY + fb.height * 0.12;
        if (pt.y >= mouthTop && pt.y <= mouthBottom) {
          hitParts.add('mouth');
        }
      }
      if (chinPt && pt.y >= chinPt.y - fb.height * 0.14 && pt.y <= chinPt.y + fb.height * 0.08) {
        hitParts.add('chin');
      }
      if (hitParts.size === 0) {
        hitParts.add('face');
      }
    }
  }
  return Array.from(hitParts);
}

function buildRejectionResult(params: {
  reason: string;
  flags: PhotoCheckFlag[];
  width: number;
  height: number;
  blurScore: number;
  brightnessScore: number;
  faceCount: number;
  confidenceScore: number;
  faceDetectorAvailable: boolean;
  backendVerified: boolean;
}): PhotoVerificationCheckResult {
  const uniqueFlags = Array.from(new Set(params.flags));
  const flagCodes = uniqueFlags.join(',').slice(0, 240);
  const summary = `Rejected: ${params.reason} Does not confirm identity.`.slice(0, 400);
  return {
    passed: false,
    status: 'rejected',
    rejectionReason: params.reason,
    flags: uniqueFlags,
    flagCodes,
    summary,
    warnings: [params.reason],
    width: params.width,
    height: params.height,
    blurScore: params.blurScore,
    brightnessScore: params.brightnessScore,
    faceCount: params.faceCount,
    confidenceScore: params.confidenceScore,
    faceDetectorAvailable: params.faceDetectorAvailable,
    backendVerified: params.backendVerified,
  };
}

/**
 * Sends the actual photograph bytes to POST /api/verify-student-photo for strict
 * backend full-face occlusion & visibility classification (eyes, nose, mouth, chin,
 * hands, masks, scarves, sunglasses, side profiles, blur, and non-face scenes).
 */
export async function revalidateStudentPhotoOnBackend(
  file: File
): Promise<BackendPhotoVerdict> {
  const fileErr = validateStudentPhotoFile(file);
  if (fileErr) {
    throw new Error(fileErr);
  }

  const formData = new FormData();
  formData.append('photo', file, file.name);

  let response: Response;
  try {
    response = await fetch(resolveVerifyEndpoint(), {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new Error(
      'Unable to reach the server to verify your photograph. Please check your connection and try again.'
    );
  }

  const rawText = await response.text();
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  let data: Partial<BackendPhotoVerdict> & { error?: string; code?: string } = {};
  if (rawText.trim() && contentType.includes('application/json')) {
    try {
      data = JSON.parse(rawText) as typeof data;
    } catch {
      data = {};
    }
  }

  if (!response.ok) {
    if (response.status === 404 && !data.error) {
      throw new Error(
        'Photo verification service (/api/verify-student-photo) is not deployed on this host yet. Please deploy netlify/functions/verify-student-photo.ts and redeploy the site.'
      );
    }
    if (response.status === 502 && !data.error) {
      throw new Error(
        'Photo verification service is temporarily unavailable (HTTP 502). Please wait a moment and try again.'
      );
    }
    throw new Error(
      data.error ||
        'Photo verification service is temporarily unavailable. Please wait a moment and try uploading again.'
    );
  }

  if (!contentType.includes('application/json') || typeof data.passed !== 'boolean') {
    throw new Error(
      'Photo verification service returned an unexpected response and is temporarily unavailable. Please try again shortly.'
    );
  }

  return {
    passed: Boolean(data.passed),
    status:
      data.status === 'pending_review' || data.status === 'flagged' || data.status === 'rejected'
        ? data.status
        : 'rejected',
    decision:
      data.decision === 'passed' || data.decision === 'manual_review' || data.decision === 'rejected'
        ? data.decision
        : 'rejected',
    flags: Array.isArray(data.flags) ? data.flags.map(String) : [],
    rejectionReason: data.rejectionReason,
    warnings: Array.isArray(data.warnings) ? data.warnings.map(String) : [],
    summary:
      typeof data.summary === 'string' && data.summary.trim()
        ? data.summary.slice(0, 400)
        : 'Backend face visibility verification completed. Does not confirm identity.',
    faceCount: typeof data.faceCount === 'number' ? data.faceCount : 0,
    confidence:
      data.confidence === 'high' || data.confidence === 'medium' || data.confidence === 'low'
        ? data.confidence
        : 'low',
    backendChecked: true,
  };
}

/**
 * Defense-in-depth strict student photo verification:
 * 1) Local image sanity (type, size, resolution, exposure).
 * 2) Client-side MediaPipe FaceLandmarker (478 3D landmarks + head pose yaw/pitch/roll)
 *    and HandLandmarker (detects hands covering eyes/nose/mouth/chin).
 * 3) Server-side occlusion & full-face visibility classifier (/api/verify-student-photo)
 *    checking BOTH eyes, nose, mouth, chin, hands, masks, scarves, sunglasses, side profiles,
 *    blur, and non-face scenes (beds, products, wallpapers, landscapes).
 *
 * NEVER claims to confirm a person's real identity.
 */
export async function analyzeStudentPhoto(file: File): Promise<PhotoVerificationCheckResult> {
  const img = await loadImageElement(file);
  const width = img.naturalWidth || 0;
  const height = img.naturalHeight || 0;

  if (width < 180 || height < 180) {
    return buildRejectionResult({
      reason:
        'Image resolution is too low. Please upload a clearer, front-facing photograph (at least 180×180 pixels).',
      flags: ['low_resolution'],
      width,
      height,
      blurScore: 0,
      brightnessScore: 0,
      faceCount: 0,
      confidenceScore: 0,
      faceDetectorAvailable: false,
      backendVerified: false,
    });
  }

  const canvas = renderNormalizedCanvas(img, 768);
  const globalQuality = computeSharpnessAndBrightness(canvas);

  if (globalQuality.brightnessScore < 28) {
    return buildRejectionResult({
      reason:
        'Photo is too dark to clearly see your face. Please upload a well-lit front-facing photograph.',
      flags: ['too_dark'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: 0,
      confidenceScore: 0,
      faceDetectorAvailable: false,
      backendVerified: false,
    });
  }
  if (globalQuality.brightnessScore > 245) {
    return buildRejectionResult({
      reason:
        'Photo is overexposed or nearly blank. Please upload a clear, balanced front-facing photograph.',
      flags: ['too_bright'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: 0,
      confidenceScore: 0,
      faceDetectorAvailable: false,
      backendVerified: false,
    });
  }

  // Layer 1: MediaPipe FaceLandmarker (478 3D mesh landmarks + head pose) & HandLandmarker
  let faceCount = -1;
  let faceLandmarks: NormalizedLandmark[] | null = null;
  let handLandmarks: NormalizedLandmark[][] = [];
  let headPose: { yaw: number; pitch: number; roll: number } | null = null;
  let faceDetectorAvailable = false;

  try {
    const faceLandmarker = await getFaceLandmarker();
    faceDetectorAvailable = true;
    const faceResult = faceLandmarker.detect(canvas);
    const faces = Array.isArray(faceResult?.faceLandmarks) ? faceResult.faceLandmarks : [];
    faceCount = faces.length;

    if (faceCount === 0) {
      return buildRejectionResult({
        reason:
          'No clear human face was detected. Product photos, bed/room photos, wallpapers, landscapes, animals, and fully covered faces are not accepted. Please upload a clear front-facing photo showing your entire face.',
        flags: ['face_missing'],
        width,
        height,
        blurScore: globalQuality.blurScore,
        brightnessScore: globalQuality.brightnessScore,
        faceCount: 0,
        confidenceScore: 0,
        faceDetectorAvailable: true,
        backendVerified: false,
      });
    }

    if (faceCount > 1) {
      return buildRejectionResult({
        reason: `Multiple faces (${faceCount}) were detected. Please upload a solo photograph showing only the student's face.`,
        flags: ['multiple_faces'],
        width,
        height,
        blurScore: globalQuality.blurScore,
        brightnessScore: globalQuality.brightnessScore,
        faceCount,
        confidenceScore: 0,
        faceDetectorAvailable: true,
        backendVerified: false,
      });
    }

    faceLandmarks = faces[0];
    const matrix = faceResult.facialTransformationMatrixes?.[0]?.data;
    headPose = estimateHeadPoseDegrees(matrix);

    // Check head pose (reject side profiles and steeply turned/tilted faces)
    if (headPose) {
      if (Math.abs(headPose.yaw) > 24) {
        return buildRejectionResult({
          reason:
            'Side profile or turned head detected. Please face the camera straight on so both eyes, nose, mouth, and chin are visible.',
          flags: ['side_profile'],
          width,
          height,
          blurScore: globalQuality.blurScore,
          brightnessScore: globalQuality.brightnessScore,
          faceCount: 1,
          confidenceScore: 0,
          faceDetectorAvailable: true,
          backendVerified: false,
        });
      }
      if (Math.abs(headPose.pitch) > 24 || Math.abs(headPose.roll) > 25) {
        return buildRejectionResult({
          reason:
            'Your head is tilted too far. Please hold the camera straight at eye level and upload a front-facing photograph.',
          flags: ['side_profile'],
          width,
          height,
          blurScore: globalQuality.blurScore,
          brightnessScore: globalQuality.brightnessScore,
          faceCount: 1,
          confidenceScore: 0,
          faceDetectorAvailable: true,
          backendVerified: false,
        });
      }
    }

    // Check key facial landmarks completeness & frame boundaries (no partial/cropped faces)
    const bounds = getLandmarkBounds(faceLandmarks);
    const faceAreaRatio = bounds.width * bounds.height;
    if (faceAreaRatio < 0.04) {
      return buildRejectionResult({
        reason:
          'Your face appears too small or far away. Please upload a closer head-and-shoulders photograph.',
        flags: ['face_too_small'],
        width,
        height,
        blurScore: globalQuality.blurScore,
        brightnessScore: globalQuality.brightnessScore,
        faceCount: 1,
        confidenceScore: 0,
        faceDetectorAvailable: true,
        backendVerified: false,
      });
    }

    const requiredLandmarks = [
      faceLandmarks[FACE_KEY_INDICES.forehead],
      faceLandmarks[FACE_KEY_INDICES.chin],
      faceLandmarks[FACE_KEY_INDICES.leftCheek],
      faceLandmarks[FACE_KEY_INDICES.rightCheek],
      faceLandmarks[FACE_KEY_INDICES.leftEyeOuter],
      faceLandmarks[FACE_KEY_INDICES.rightEyeOuter],
      faceLandmarks[FACE_KEY_INDICES.noseTip],
      faceLandmarks[FACE_KEY_INDICES.upperLip],
      faceLandmarks[FACE_KEY_INDICES.lowerLip],
    ];
    const anyOutsideFrame = requiredLandmarks.some(
      (pt) => !pt || pt.x < 0.015 || pt.x > 0.985 || pt.y < 0.015 || pt.y > 0.985
    );
    if (anyOutsideFrame) {
      return buildRejectionResult({
        reason:
          'Partial or cropped face detected. Ensure your entire face — forehead, both eyes, nose, mouth, and chin — fits comfortably inside the photo.',
        flags: ['face_cropped'],
        width,
        height,
        blurScore: globalQuality.blurScore,
        brightnessScore: globalQuality.brightnessScore,
        faceCount: 1,
        confidenceScore: 0,
        faceDetectorAvailable: true,
        backendVerified: false,
      });
    }

    // Measure blur specifically across the detected face region
    const faceRegionPx = {
      x: bounds.minX * canvas.width,
      y: bounds.minY * canvas.height,
      width: bounds.width * canvas.width,
      height: bounds.height * canvas.height,
    };
    const faceQuality = computeSharpnessAndBrightness(canvas, faceRegionPx);

    if (faceQuality.blurScore < 32 && globalQuality.blurScore < 40) {
      return buildRejectionResult({
        reason:
          'The student face appears heavily blurred or out of focus. Please upload a sharp, clear photograph.',
        flags: ['excessive_blur'],
        width,
        height,
        blurScore: faceQuality.blurScore,
        brightnessScore: faceQuality.brightnessScore,
        faceCount: 1,
        confidenceScore: 0,
        faceDetectorAvailable: true,
        backendVerified: false,
      });
    }

    if (faceQuality.brightnessScore < 34) {
      return buildRejectionResult({
        reason:
          'The face area is too dark to verify clearly. Please take a photo with bright, even lighting on your face.',
        flags: ['too_dark'],
        width,
        height,
        blurScore: faceQuality.blurScore,
        brightnessScore: faceQuality.brightnessScore,
        faceCount: 1,
        confidenceScore: 0,
        faceDetectorAvailable: true,
        backendVerified: false,
      });
    }

    // Detect hands overlapping the face using MediaPipe HandLandmarker (21 landmarks per hand)
    try {
      const handLandmarker = await getHandLandmarker();
      const handResult = handLandmarker.detect(canvas);
      handLandmarks = Array.isArray(handResult?.landmarks) ? handResult.landmarks : [];
      const coveredParts = detectHandCoveringFace(handLandmarks, faceLandmarks);
      if (coveredParts.length > 0) {
        return buildRejectionResult({
          reason: `A hand appears to be covering your ${coveredParts.join(', ')}. Please lower your hand and upload a clear front-facing photograph with your complete face uncovered.`,
          flags: ['hand_covering_face'],
          width,
          height,
          blurScore: faceQuality.blurScore,
          brightnessScore: faceQuality.brightnessScore,
          faceCount: 1,
          confidenceScore: 0,
          faceDetectorAvailable: true,
          backendVerified: false,
        });
      }
    } catch {
      // HandLandmarker init failure is still caught by the backend occlusion classifier below
    }
  } catch {
    faceDetectorAvailable = false;
  }

  // Layer 2: Strict backend occlusion & full-face visibility classifier
  let backendVerdict: BackendPhotoVerdict;
  try {
    backendVerdict = await revalidateStudentPhotoOnBackend(file);
  } catch (backendErr) {
    const errMessage =
      backendErr instanceof Error
        ? backendErr.message
        : 'Photo verification service is temporarily unavailable right now. Please wait a moment and try again.';
    return {
      passed: false,
      status: 'rejected',
      rejectionReason: errMessage,
      flags: ['detector_unavailable'],
      flagCodes: 'detector_unavailable',
      summary: `Verification unavailable: ${errMessage}`.slice(0, 400),
      warnings: [errMessage],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount,
      confidenceScore: 0,
      faceDetectorAvailable,
      backendVerified: false,
    };
  }

  if (!backendVerdict.passed || backendVerdict.decision === 'rejected') {
    return buildRejectionResult({
      reason:
        backendVerdict.rejectionReason ||
        'Your photograph did not pass full-face visibility checks. Please upload a clear, front-facing photograph with your eyes, nose, mouth, and chin completely uncovered.',
      flags: (backendVerdict.flags as PhotoCheckFlag[]).length > 0
        ? (backendVerdict.flags as PhotoCheckFlag[])
        : ['possible_occlusion'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: backendVerdict.faceCount,
      confidenceScore: 0,
      faceDetectorAvailable,
      backendVerified: true,
    });
  }

  // Non-blocking warnings: send for manual admin review instead of auto-approving
  const flags: PhotoCheckFlag[] = [...(backendVerdict.flags as PhotoCheckFlag[])];
  const warnings: string[] = [...backendVerdict.warnings];

  if (faceLandmarks) {
    const bounds = getLandmarkBounds(faceLandmarks);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    if (centerX < 0.2 || centerX > 0.8 || centerY < 0.15 || centerY > 0.85) {
      flags.push('face_off_center');
      warnings.push('Your face is slightly off-center. Centering your face helps manual admin review.');
    }
    if (globalQuality.blurScore < 55) {
      flags.push('mild_blur');
      warnings.push('The photograph is slightly soft. It will be flagged for manual review.');
    }
  } else if (!faceDetectorAvailable) {
    flags.push('manual_review_recommended');
    warnings.push(
      'Local face mesh could not run in this browser; backend occlusion check passed and the photo is queued for manual admin review.'
    );
  }

  const isFlagged =
    backendVerdict.status === 'flagged' ||
    backendVerdict.decision === 'manual_review' ||
    flags.length > 0;

  if (isFlagged && !flags.includes('manual_review_recommended')) {
    flags.push('manual_review_recommended');
  }

  const uniqueFlags = Array.from(new Set(flags));
  const flagCodes = uniqueFlags.join(',').slice(0, 240);

  return {
    passed: true,
    status: isFlagged ? 'flagged' : 'pending_review',
    flags: uniqueFlags,
    flagCodes,
    summary: backendVerdict.summary.slice(0, 400),
    warnings: Array.from(new Set(warnings)),
    width,
    height,
    blurScore: globalQuality.blurScore,
    brightnessScore: globalQuality.brightnessScore,
    faceCount: Math.max(1, backendVerdict.faceCount),
    confidenceScore:
      backendVerdict.confidence === 'high'
        ? 0.95
        : backendVerdict.confidence === 'medium'
        ? 0.7
        : 0.45,
    faceDetectorAvailable,
    backendVerified: true,
  };
}

export function getPhotoStatusMeta(status?: string): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'approved':
      return {
        label: 'Photo Approved',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'rejected':
      return {
        label: 'Photo Rejected',
        className: 'bg-red-50 text-red-800 border-red-200',
      };
    case 'reupload_requested':
      return {
        label: 'New Photo Requested',
        className: 'bg-orange-50 text-orange-800 border-orange-200',
      };
    case 'flagged':
      return {
        label: 'Flagged for Review',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    default:
      return {
        label: 'Pending Photo Review',
        className: 'bg-slate-100 text-slate-700 border-slate-200',
      };
  }
}

export function formatPhotoFlagCodes(codes?: string): string[] {
  if (!codes || !codes.trim()) return [];
  return codes
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => PHOTO_FLAG_LABELS[c] || c);
}
