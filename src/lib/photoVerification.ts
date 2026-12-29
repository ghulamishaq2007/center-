import { FaceDetector, FilesetResolver, type Detection } from '@mediapipe/tasks-vision';
import type { PhotoVerificationStatus } from './types';

export const MAX_STUDENT_PHOTO_BYTES = 5 * 1024 * 1024;
export const ALLOWED_STUDENT_PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png'];
export const ALLOWED_STUDENT_PHOTO_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png'];

const MEDIAPIPE_WASM_BASE = '/mediapipe/wasm';
const MEDIAPIPE_FACE_MODEL_URL = '/mediapipe/models/blaze_face_short_range.tflite';

const MIN_DETECTION_CONFIDENCE = 0.6;
const STRICT_PASS_CONFIDENCE = 0.68;

export type PhotoCheckFlag =
  | 'face_missing'
  | 'multiple_faces'
  | 'low_face_confidence'
  | 'face_too_small'
  | 'face_cropped'
  | 'face_off_center'
  | 'excessive_blur'
  | 'mild_blur'
  | 'low_resolution'
  | 'too_dark'
  | 'too_bright'
  | 'possible_occlusion'
  | 'possible_sunglasses'
  | 'possible_mask'
  | 'detector_unavailable'
  | 'manual_review_recommended';

export interface PhotoVerificationCheckResult {
  /**
   * True ONLY when a real human face was confidently detected and no blocking
   * rejection rule was triggered. Form submission must be blocked when false.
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
  confidenceScore: number; // 0..1 highest detection score
  faceDetectorAvailable: boolean;
}

export const PHOTO_FLAG_LABELS: Record<string, string> = {
  face_missing: 'No human face detected',
  multiple_faces: 'Multiple faces detected',
  low_face_confidence: 'Face is unclear or low confidence',
  face_too_small: 'Face appears too far or small',
  face_cropped: 'Face is partially cut off',
  face_off_center: 'Face is off-center',
  excessive_blur: 'Photo is too blurry',
  mild_blur: 'Photo is slightly soft / blurry',
  low_resolution: 'Low image resolution',
  too_dark: 'Photo is too dark / low light',
  too_bright: 'Photo is overexposed / too bright',
  possible_occlusion: 'Face may be partially covered',
  possible_sunglasses: 'Possible sunglasses or dark eye region',
  possible_mask: 'Possible mask or covered lower face',
  detector_unavailable: 'Face verification unavailable',
  manual_review_recommended: 'Manual admin check required',
};

let detectorPromise: Promise<FaceDetector> | null = null;

async function getFaceDetector(): Promise<FaceDetector> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);
      return FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MEDIAPIPE_FACE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: MIN_DETECTION_CONFIDENCE,
        minSuppressionThreshold: 0.3,
      });
    })().catch((err) => {
      // Allow clean retry on subsequent upload attempts if init fails transiently
      detectorPromise = null;
      throw err;
    });
  }
  return detectorPromise;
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

function renderNormalizedCanvas(img: HTMLImageElement, maxDim = 640): HTMLCanvasElement {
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
  contrastStd: number;
} {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { blurScore: 0, brightnessScore: 0, contrastStd: 0 };
  }

  const rx = region ? Math.max(0, Math.floor(region.x)) : 0;
  const ry = region ? Math.max(0, Math.floor(region.y)) : 0;
  const rw = region
    ? Math.max(12, Math.min(canvas.width - rx, Math.ceil(region.width)))
    : canvas.width;
  const rh = region
    ? Math.max(12, Math.min(canvas.height - ry, Math.ceil(region.height)))
    : canvas.height;

  // Downsample large regions to max 220px for consistent Laplacian variance scale
  const sampleScale = Math.min(1, 220 / Math.max(rw, rh));
  const sw = Math.max(12, Math.round(rw * sampleScale));
  const sh = Math.max(12, Math.round(rh * sampleScale));

  const temp = document.createElement('canvas');
  temp.width = sw;
  temp.height = sh;
  const tctx = temp.getContext('2d', { willReadFrequently: true });
  if (!tctx) {
    return { blurScore: 0, brightnessScore: 0, contrastStd: 0 };
  }
  tctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, sw, sh);

  const { data } = tctx.getImageData(0, 0, sw, sh);
  const gray = new Float32Array(sw * sh);

  let sumLum = 0;
  let sumLumSq = 0;
  for (let i = 0; i < sw * sh; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = lum;
    sumLum += lum;
    sumLumSq += lum * lum;
  }
  const n = sw * sh;
  const brightnessScore = sumLum / n;
  const contrastStd = Math.sqrt(Math.max(0, sumLumSq / n - brightnessScore * brightnessScore));

  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < sh - 1; y += 1) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x += 1) {
      const idx = row + x;
      const lap =
        gray[idx - sw] +
        gray[idx + sw] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count += 1;
    }
  }
  if (count === 0) {
    return {
      blurScore: 0,
      brightnessScore: Math.round(brightnessScore),
      contrastStd: Math.round(contrastStd),
    };
  }
  const mean = lapSum / count;
  const variance = Math.max(0, lapSqSum / count - mean * mean);
  return {
    blurScore: Math.round(variance),
    brightnessScore: Math.round(brightnessScore),
    contrastStd: Math.round(contrastStd),
  };
}

/**
 * Best-effort heuristic for flagging potential sunglasses (very dark eye band relative to cheeks)
 * or masks/covered lower face (very low color/luminance variance or sharp unnatural color block
 * in lower half of detected face). Only flags for manual admin review — never claims identity.
 */
function inspectFaceOcclusionSignals(
  canvas: HTMLCanvasElement,
  box: { originX: number; originY: number; width: number; height: number }
): { possibleSunglasses: boolean; possibleMask: boolean } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || box.width < 24 || box.height < 24) {
    return { possibleSunglasses: false, possibleMask: false };
  }

  const sampleStats = (
    rx: number,
    ry: number,
    rw: number,
    rh: number
  ): { avgLum: number; stdLum: number; avgSat: number; darkRatio: number } | null => {
    const x = Math.max(0, Math.floor(rx));
    const y = Math.max(0, Math.floor(ry));
    const w = Math.max(4, Math.min(canvas.width - x, Math.floor(rw)));
    const h = Math.max(4, Math.min(canvas.height - y, Math.floor(rh)));
    if (w < 4 || h < 4) return null;

    const { data } = ctx.getImageData(x, y, w, h);
    let sumLum = 0;
    let sumLumSq = 0;
    let sumSat = 0;
    let darkCount = 0;
    const total = w * h;
    for (let i = 0; i < total; i += 1) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      sumLum += lum;
      sumLumSq += lum * lum;
      sumSat += sat;
      if (lum < 42) darkCount += 1;
    }
    const avgLum = sumLum / total;
    const stdLum = Math.sqrt(Math.max(0, sumLumSq / total - avgLum * avgLum));
    return { avgLum, stdLum, avgSat: sumSat / total, darkRatio: darkCount / total };
  };

  // Eye region (22%–46% height) vs upper-cheek/forehead baseline
  const eyeBand = sampleStats(
    box.originX + box.width * 0.12,
    box.originY + box.height * 0.22,
    box.width * 0.76,
    box.height * 0.22
  );
  const cheekBand = sampleStats(
    box.originX + box.width * 0.18,
    box.originY + box.height * 0.48,
    box.width * 0.64,
    box.height * 0.16
  );
  const lowerFaceBand = sampleStats(
    box.originX + box.width * 0.18,
    box.originY + box.height * 0.62,
    box.width * 0.64,
    box.height * 0.30
  );

  let possibleSunglasses = false;
  if (eyeBand && cheekBand) {
    // Dark sunglasses typically drop eye-band luminance steeply below mid-face brightness
    if (eyeBand.darkRatio > 0.38 && cheekBand.avgLum - eyeBand.avgLum > 42) {
      possibleSunglasses = true;
    } else if (eyeBand.avgLum < 45 && cheekBand.avgLum > 85) {
      possibleSunglasses = true;
    }
  }

  let possibleMask = false;
  if (lowerFaceBand && cheekBand) {
    // Solid surgical/cloth masks tend to produce flat texture and strong luminance/saturation shift vs skin
    const lumJump = Math.abs(lowerFaceBand.avgLum - cheekBand.avgLum);
    const satJump = Math.abs(lowerFaceBand.avgSat - cheekBand.avgSat);
    if ((lumJump > 48 || satJump > 0.28) && lowerFaceBand.stdLum < 22) {
      possibleMask = true;
    }
  }

  return { possibleSunglasses, possibleMask };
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
  };
}

/**
 * Strict client-side student photo verification using MediaPipe FaceDetector (BlazeFace).
 * - REJECTS photos with no detectable human face (products, wallpapers, landscapes, animals, etc.),
 *   multiple faces, severely cropped/small/blurry/dark images, or failed detection.
 * - FLAGS possible masks, sunglasses, borderline lighting, or off-center framing for manual review.
 * - NEVER claims to confirm a person's real identity — an authorized admin still manually reviews every photo.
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
    });
  }

  const canvas = renderNormalizedCanvas(img, 640);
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
    });
  }

  // Run real MediaPipe human face detection (fail closed if detector fails to load)
  let detections: Detection[];
  try {
    const detector = await getFaceDetector();
    const result = detector.detect(canvas);
    detections = Array.isArray(result?.detections) ? result.detections : [];
  } catch {
    return buildRejectionResult({
      reason:
        'Automatic human face detection could not initialize in this browser right now. Please wait a moment and try uploading your photograph again.',
      flags: ['detector_unavailable'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: -1,
      confidenceScore: 0,
      faceDetectorAvailable: false,
    });
  }

  const faceCount = detections.length;
  const bestScore =
    faceCount > 0
      ? Math.max(...detections.map((d) => d.categories?.[0]?.score ?? 0))
      : 0;

  // HARD REJECT: No human face found (rejects product photos, wallpapers, landscapes, animals, etc.)
  if (faceCount === 0) {
    return buildRejectionResult({
      reason:
        'No clear human face was detected in this image. Product photos, wallpapers, landscapes, animals, and unrelated pictures are not accepted. Please upload a clear, front-facing photograph of the student.',
      flags: ['face_missing'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: 0,
      confidenceScore: 0,
      faceDetectorAvailable: true,
    });
  }

  // HARD REJECT: Multiple faces detected
  if (faceCount > 1) {
    return buildRejectionResult({
      reason:
        `Multiple faces (${faceCount}) were detected. Please upload a clear solo photograph showing only the student's face.`,
      flags: ['multiple_faces'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount,
      confidenceScore: bestScore,
      faceDetectorAvailable: true,
    });
  }

  const detection = detections[0];
  const score = detection.categories?.[0]?.score ?? 0;
  const box = detection.boundingBox;

  if (!box || box.width <= 0 || box.height <= 0 || score < STRICT_PASS_CONFIDENCE) {
    return buildRejectionResult({
      reason:
        'The detected face is not clear enough or appears partially obscured/sideways. Please upload a clear, straight, front-facing student photograph without coverings.',
      flags: ['low_face_confidence'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: 1,
      confidenceScore: score,
      faceDetectorAvailable: true,
    });
  }

  const faceAreaRatio = (box.width * box.height) / (canvas.width * canvas.height);
  if (faceAreaRatio < 0.04) {
    return buildRejectionResult({
      reason:
        'The face appears too small or far away in the photo. Please upload a closer head-and-shoulders photograph.',
      flags: ['face_too_small'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: 1,
      confidenceScore: score,
      faceDetectorAvailable: true,
    });
  }

  // Reject heavily cropped faces extending far outside canvas boundaries
  const overlapLeft = Math.max(0, box.originX);
  const overlapTop = Math.max(0, box.originY);
  const overlapRight = Math.min(canvas.width, box.originX + box.width);
  const overlapBottom = Math.min(canvas.height, box.originY + box.height);
  const visibleArea =
    Math.max(0, overlapRight - overlapLeft) * Math.max(0, overlapBottom - overlapTop);
  const visibleRatio = visibleArea / (box.width * box.height);
  if (visibleRatio < 0.82) {
    return buildRejectionResult({
      reason:
        'Part of the face appears cut off at the edge of the image. Please upload a full, centered front-facing photograph.',
      flags: ['face_cropped'],
      width,
      height,
      blurScore: globalQuality.blurScore,
      brightnessScore: globalQuality.brightnessScore,
      faceCount: 1,
      confidenceScore: score,
      faceDetectorAvailable: true,
    });
  }

  // Measure sharpness specifically inside the detected face region so sharp backgrounds don't mask blurry faces
  const faceQuality = computeSharpnessAndBrightness(canvas, {
    x: overlapLeft,
    y: overlapTop,
    width: Math.max(12, overlapRight - overlapLeft),
    height: Math.max(12, overlapBottom - overlapTop),
  });

  if (faceQuality.blurScore < 28 && globalQuality.blurScore < 35) {
    return buildRejectionResult({
      reason:
        'The student face appears excessively blurry or out of focus. Please upload a sharp, clear photograph.',
      flags: ['excessive_blur'],
      width,
      height,
      blurScore: faceQuality.blurScore,
      brightnessScore: faceQuality.brightnessScore,
      faceCount: 1,
      confidenceScore: score,
      faceDetectorAvailable: true,
    });
  }

  if (faceQuality.brightnessScore < 32) {
    return buildRejectionResult({
      reason:
        'The face area is too dark to verify clearly. Please take a photo with bright, even lighting on your face.',
      flags: ['too_dark'],
      width,
      height,
      blurScore: faceQuality.blurScore,
      brightnessScore: faceQuality.brightnessScore,
      faceCount: 1,
      confidenceScore: score,
      faceDetectorAvailable: true,
    });
  }

  // Non-blocking warnings → passed: true, status: 'flagged' for manual admin review
  const flags: PhotoCheckFlag[] = [];
  const warnings: string[] = [];

  if (faceAreaRatio < 0.08) {
    flags.push('face_too_small');
    warnings.push('Your face appears slightly small in the frame. A closer headshot is recommended.');
  }

  const centerX = (box.originX + box.width / 2) / canvas.width;
  const centerY = (box.originY + box.height / 2) / canvas.height;
  if (centerX < 0.2 || centerX > 0.8 || centerY < 0.15 || centerY > 0.85) {
    flags.push('face_off_center');
    warnings.push('Your face is off-center. Centering your face helps admin verification.');
  }

  if (faceQuality.blurScore < 55) {
    flags.push('mild_blur');
    warnings.push('The photograph is slightly soft/blurry. It will be flagged for manual review.');
  }

  if (faceQuality.brightnessScore < 52) {
    flags.push('too_dark');
    warnings.push('Lighting on your face is somewhat dim. Flagged for manual admin review.');
  } else if (faceQuality.brightnessScore > 232) {
    flags.push('too_bright');
    warnings.push('Lighting on your face is slightly overexposed. Flagged for manual admin review.');
  }

  if (width < 260 || height < 260) {
    flags.push('low_resolution');
    warnings.push('Image resolution is modest. A clearer photo is recommended.');
  }

  // Check MediaPipe keypoints presence and occlusion heuristics (masks / sunglasses)
  const keypoints = detection.keypoints || [];
  const occlusion = inspectFaceOcclusionSignals(canvas, box);
  if (keypoints.length < 4) {
    flags.push('possible_occlusion');
    warnings.push('Some facial landmarks could not be confirmed clearly. Flagged for manual review.');
  }
  if (occlusion.possibleSunglasses) {
    flags.push('possible_sunglasses');
    warnings.push(
      'The eye region appears unusually dark (possible sunglasses or shadows). If you are wearing sunglasses, please upload a photo without them; otherwise it will be reviewed manually.'
    );
  }
  if (occlusion.possibleMask) {
    flags.push('possible_mask');
    warnings.push(
      'The lower face appears covered or unusually uniform (possible face mask). If you are wearing a mask, please upload an uncovered photo; otherwise it will be reviewed manually.'
    );
  }

  const isFlagged = flags.length > 0;
  if (isFlagged) {
    flags.push('manual_review_recommended');
  }

  const uniqueFlags = Array.from(new Set(flags));
  const flagCodes = uniqueFlags.join(',').slice(0, 240);
  const confPct = Math.round(score * 100);

  let summary = '';
  if (isFlagged) {
    const labelList = uniqueFlags
      .filter((f) => f !== 'manual_review_recommended')
      .map((f) => PHOTO_FLAG_LABELS[f] || f);
    summary = `Human face detected (${confPct}% confidence), flagged for manual review: ${labelList.join('; ')}. Does not confirm identity.`;
  } else {
    summary = `Human face detected (${confPct}% confidence, ${width}×${height}px, sharpness ${faceQuality.blurScore}). Pending manual admin approval (does not confirm identity).`;
  }

  return {
    passed: true,
    status: isFlagged ? 'flagged' : 'pending_review',
    flags: uniqueFlags,
    flagCodes,
    summary: summary.slice(0, 400),
    warnings,
    width,
    height,
    blurScore: faceQuality.blurScore,
    brightnessScore: faceQuality.brightnessScore,
    faceCount: 1,
    confidenceScore: score,
    faceDetectorAvailable: true,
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
