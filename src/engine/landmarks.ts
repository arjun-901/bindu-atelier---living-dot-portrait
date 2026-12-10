export const PORTRAIT_IMAGE_URL = '/assets/aistudio/neha_99c6aebc.jpeg';
export const PORTRAIT_WIDTH = 566;
export const PORTRAIT_HEIGHT = 758;

export interface EyeLandmark {
  /** Outer/leftmost corner of eye aperture in image px */
  leftX: number;
  leftY: number;
  /** Inner/rightmost corner of eye aperture in image px */
  rightX: number;
  rightY: number;
  /** Center X of almond aperture */
  centerX: number;
  /** Center Y of almond aperture */
  centerY: number;
  /** Half-width of almond aperture */
  rx: number;
  /** Upper eyelid apex Y (lash line) */
  upperY: number;
  /** Lower eyelid nadir Y (lash line) */
  lowerY: number;
  /** Original iris center in reference photo */
  irisX: number;
  irisY: number;
  /** Radius of iris in image px */
  irisRadius: number;
  /** Max horizontal iris travel toward viewer-left (negative) and viewer-right (positive) */
  maxShiftLeft: number;
  maxShiftRight: number;
  /** Max vertical iris travel upward (negative) and downward (positive) */
  maxShiftUp: number;
  maxShiftDown: number;
  /** Reference sample box for natural sclera luminance */
  scleraSample: { x0: number; x1: number; y0: number; y1: number };
  /** Reference sample box for natural upper eyelid skin luminance */
  lidSkinSample: { x0: number; x1: number; y0: number; y1: number };
}

export const LEFT_EYE: EyeLandmark = {
  leftX: 242,
  leftY: 315.5,
  rightX: 300,
  rightY: 314.5,
  centerX: 271,
  centerY: 314.5,
  rx: 29,
  upperY: 306.5,
  lowerY: 321.5,
  irisX: 266.5,
  irisY: 313.0,
  irisRadius: 11.4,
  maxShiftLeft: 7.2,
  maxShiftRight: 11.2,
  maxShiftUp: 2.2,
  maxShiftDown: 4.9,
  scleraSample: { x0: 281, x1: 295, y0: 313, y1: 318 },
  lidSkinSample: { x0: 256, x1: 286, y0: 292, y1: 299 },
};

export const RIGHT_EYE: EyeLandmark = {
  leftX: 360,
  leftY: 314.0,
  rightX: 411,
  rightY: 313.0,
  centerX: 385.5,
  centerY: 313.0,
  rx: 25.5,
  upperY: 304.8,
  lowerY: 320.2,
  irisX: 376.5,
  irisY: 311.8,
  irisRadius: 10.6,
  maxShiftLeft: 6.4,
  maxShiftRight: 10.4,
  maxShiftUp: 2.2,
  maxShiftDown: 4.7,
  scleraSample: { x0: 390, x1: 403, y0: 312, y1: 317 },
  lidSkinSample: { x0: 368, x1: 396, y0: 291, y1: 297 },
};

export const FACE_EXPRESSION_POINTS = {
  mouthLeft: { x: 286, y: 429 },
  mouthRight: { x: 382, y: 427 },
  mouthCenter: { x: 335, y: 433 },
  browLeft: { x: 268, y: 278 },
  browRight: { x: 386, y: 275 },
  cheekLeft: { x: 265, y: 344 },
  cheekRight: { x: 388, y: 341 },
  faceCenter: { x: 332, y: 356 },
};

export interface ExpressionState {
  /** Horizontal gaze: -1 (viewer left / bai taraf) to +1 (viewer right / dai taraf) */
  gazeX: number;
  /** Vertical gaze: -0.4 (slightly up) to +1 (down / niche ki taraf) */
  gazeY: number;
  /** Eyelid closure: 0 (open) to 1 (fully closed) */
  blink: number;
  /** Gentle Duchenne micro-smile: 0 (neutral photo) to 1 (warm subtle smile) */
  smile: number;
  /** Subtle eyebrow poise: -0.4 (softly relaxed) to +0.5 (gentle lift) */
  brow: number;
  /** Slow breathing cycle phase: -1 to +1 */
  breath: number;
}

export interface ChoreographyBeat {
  id: string;
  indexLabel: string;
  title: string;
  hindiCue: string;
  description: string;
  startSec: number;
  endSec: number;
}

export const CHOREOGRAPHY_DURATION = 25.0;

export const CHOREOGRAPHY_BEATS: ChoreographyBeat[] = [
  {
    id: 'front',
    indexLabel: '01',
    title: 'Front Gaze',
    hindiCue: 'Samne',
    description: 'Calm, direct eye contact preserving every original contour',
    startSec: 0.0,
    endSec: 2.8,
  },
  {
    id: 'blink-down',
    indexLabel: '02',
    title: 'Blink & Look Down',
    hindiCue: 'Palke jhapkaake niche',
    description: 'Slow, soft eyelid closure opening into a quiet downward glance',
    startSec: 2.8,
    endSec: 7.4,
  },
  {
    id: 'look-right',
    indexLabel: '03',
    title: 'Look Right',
    hindiCue: 'Dai taraf',
    description: 'Unrushed lateral eye glide toward the right with relaxed poise',
    startSec: 7.4,
    endSec: 11.8,
  },
  {
    id: 'look-left',
    indexLabel: '04',
    title: 'Look Left',
    hindiCue: 'Bai taraf',
    description: 'Silky sweep across to the left with a natural mid-motion flutter',
    startSec: 11.8,
    endSec: 16.4,
  },
  {
    id: 'look-down',
    indexLabel: '05',
    title: 'Look Down',
    hindiCue: 'Ek bar niche',
    description: 'Gentle downward gaze with softly lowered lids and quiet warmth',
    startSec: 16.4,
    endSec: 20.2,
  },
  {
    id: 'front-smile',
    indexLabel: '06',
    title: 'Front & Warm Smile',
    hindiCue: 'Fir samne aur muskaan',
    description: 'Returning straight ahead with a soft blink and delicate smile',
    startSec: 20.2,
    endSec: 25.0,
  },
];

function smootherstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

function bellPulse(t: number, center: number, halfWidth: number): number {
  const d = Math.abs(t - center) / halfWidth;
  if (d >= 1) return 0;
  // Asymmetric human blink feel via smooth cosine squared
  const u = Math.cos(d * Math.PI * 0.5);
  return u * u * u;
}

interface Keyframe {
  t: number;
  gazeX: number;
  gazeY: number;
  smile: number;
  brow: number;
}

const KEYFRAMES: Keyframe[] = [
  // 01. Front Gaze (calm beginning)
  { t: 0.0, gazeX: 0.0, gazeY: 0.0, smile: 0.14, brow: 0.04 },
  { t: 2.6, gazeX: 0.0, gazeY: 0.0, smile: 0.14, brow: 0.04 },

  // 02. Soft Blink & Look Down (palke jhapkaake niche ki taraf)
  { t: 4.2, gazeX: 0.0, gazeY: 0.94, smile: 0.42, brow: -0.24 },
  { t: 6.9, gazeX: 0.0, gazeY: 0.92, smile: 0.46, brow: -0.22 },

  // 03. Look Right (ek bar dai taraf)
  { t: 8.8, gazeX: 0.95, gazeY: 0.08, smile: 0.28, brow: 0.20 },
  { t: 11.4, gazeX: 0.94, gazeY: 0.06, smile: 0.26, brow: 0.18 },

  // 04. Look Left (aur ek taraf bai taraf)
  { t: 13.7, gazeX: -0.92, gazeY: 0.06, smile: 0.34, brow: 0.18 },
  { t: 16.0, gazeX: -0.90, gazeY: 0.08, smile: 0.32, brow: 0.15 },

  // 05. Look Down Again (aur ek bar niche)
  { t: 17.7, gazeX: 0.0, gazeY: 0.90, smile: 0.50, brow: -0.20 },
  { t: 19.8, gazeX: 0.0, gazeY: 0.88, smile: 0.52, brow: -0.18 },

  // 06. Return Front & Gentle Warm Smile (fir samne dekhe + expression)
  { t: 21.6, gazeX: 0.0, gazeY: 0.0, smile: 0.78, brow: 0.34 },
  { t: 23.6, gazeX: 0.0, gazeY: 0.0, smile: 0.88, brow: 0.36 },
  { t: 25.0, gazeX: 0.0, gazeY: 0.0, smile: 0.14, brow: 0.04 },
];

export function evaluateChoreography(
  cycleTime: number,
  absoluteTime: number
): { state: ExpressionState; activeBeatIndex: number; beatProgress: number } {
  const t = ((cycleTime % CHOREOGRAPHY_DURATION) + CHOREOGRAPHY_DURATION) % CHOREOGRAPHY_DURATION;

  // Interpolate pose keyframes smoothly
  let k0 = KEYFRAMES[0];
  let k1 = KEYFRAMES[KEYFRAMES.length - 1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (t >= KEYFRAMES[i].t && t <= KEYFRAMES[i + 1].t) {
      k0 = KEYFRAMES[i];
      k1 = KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(0.0001, k1.t - k0.t);
  const f = smootherstep((t - k0.t) / span);

  const gazeX = k0.gazeX + (k1.gazeX - k0.gazeX) * f;
  const gazeY = k0.gazeY + (k1.gazeY - k0.gazeY) * f;
  const smile = k0.smile + (k1.smile - k0.smile) * f;
  const brow = k0.brow + (k1.brow - k0.brow) * f;

  // Choreographed natural slow blinks:
  // 1) Primary graceful blink as she lowers her gaze downward (t = 3.55s)
  const blinkDownPrimary = bellPulse(t, 3.55, 0.72) * 1.0;
  // 2) Subtle natural mid-sweep flutter when glancing from right to left (t = 12.55s)
  const blinkRightToLeft = bellPulse(t, 12.55, 0.56) * 0.72;
  // 3) Soft shy blink while lowering gaze the second time (t = 17.0s)
  const blinkSecondDown = bellPulse(t, 17.0, 0.60) * 0.86;
  // 4) Clear, gentle blink as she looks back front and smiles (t = 21.85s)
  const blinkFrontSmile = bellPulse(t, 21.85, 0.58) * 0.96;

  // Anatomical upper-eyelid droop when gazing downward (keeps downward gaze soft & human)
  const downwardLidDroop = Math.max(0, gazeY) * 0.34;
  // Tiny Duchenne eyelid warmth when smiling
  const smileLidWarmth = Math.max(0, smile) * 0.04;

  const blink = Math.min(
    1,
    Math.max(
      downwardLidDroop + smileLidWarmth,
      blinkDownPrimary,
      blinkRightToLeft,
      blinkSecondDown,
      blinkFrontSmile
    )
  );

  // Serene 6.4-second breathing oscillation
  const breath = Math.sin((absoluteTime * Math.PI * 2) / 6.4);

  // Identify active beat for timeline UI
  let activeBeatIndex = 0;
  for (let i = 0; i < CHOREOGRAPHY_BEATS.length; i++) {
    const b = CHOREOGRAPHY_BEATS[i];
    if (t >= b.startSec && (t < b.endSec || i === CHOREOGRAPHY_BEATS.length - 1)) {
      activeBeatIndex = i;
      break;
    }
  }
  const activeBeat = CHOREOGRAPHY_BEATS[activeBeatIndex];
  const beatProgress = Math.max(
    0,
    Math.min(1, (t - activeBeat.startSec) / Math.max(0.001, activeBeat.endSec - activeBeat.startSec))
  );

  return {
    state: { gazeX, gazeY, blink, smile, brow, breath },
    activeBeatIndex,
    beatProgress,
  };
}
