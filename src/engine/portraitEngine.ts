import {
  FACE_EXPRESSION_POINTS,
  LEFT_EYE,
  PORTRAIT_HEIGHT,
  PORTRAIT_IMAGE_URL,
  PORTRAIT_WIDTH,
  RIGHT_EYE,
  type EyeLandmark,
  type ExpressionState,
} from './landmarks';

export type PaletteId = 'archival' | 'obsidian' | 'sepia';
export type DotPatternId = 'hex' | 'organic' | 'grid';

export interface PaletteConfig {
  id: PaletteId;
  label: string;
  paperBg: string;
  dotColor: [number, number, number];
  /** True when dark dots represent shadows on light paper; false when bright dots represent highlights on dark ground */
  isLightGround: boolean;
  /** Subtle ambient vignette tint */
  matBorder: string;
}

export const PALETTES: Record<PaletteId, PaletteConfig> = {
  archival: {
    id: 'archival',
    label: 'Archival Ink',
    paperBg: '#F6F3EC',
    dotColor: [23, 21, 19],
    isLightGround: true,
    matBorder: 'rgba(24, 22, 20, 0.09)',
  },
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian Pearl',
    paperBg: '#0B0B0D',
    dotColor: [243, 238, 229],
    isLightGround: false,
    matBorder: 'rgba(243, 238, 229, 0.12)',
  },
  sepia: {
    id: 'sepia',
    label: 'Warm Sepia',
    paperBg: '#16110E',
    dotColor: [232, 206, 168],
    isLightGround: false,
    matBorder: 'rgba(232, 206, 168, 0.14)',
  },
};

export interface DotPoint {
  /** Base coordinates in portrait image space (0..566, 0..758) */
  x: number;
  y: number;
  /** Pre-sampled baseline luminance (0..255) for static fast path */
  baseLum: number;
  /** Static intro animation scatter offset */
  scatterX: number;
  scatterY: number;
  /** Per-dot deterministic phase for gentle intro settle & living shimmer */
  phase: number;
  /** 0 = outside animated face/upper-body zones, 1 = face/expression zone, 2 = left eye, 3 = right eye */
  zone: number;
  /** Breathing weight (0..1) for subtle chest/shoulder rise */
  breathWeight: number;
}

interface EyeCache {
  landmark: EyeLandmark;
  /** Mean luminance of this eye's real sclera (0..255) */
  scleraLum: number;
  /** Mean luminance of this eye's real upper eyelid skin (0..255) */
  lidSkinLum: number;
  /** Extracted iris luminance map centered at iris (size 2*R+1 square) */
  irisGridSize: number;
  irisHalf: number;
  irisLum: Float32Array;
  irisAlpha: Float32Array;
}

const SPRITE_LEVELS = 40;
const SPRITE_CELL = 24; // High-res offscreen cell per dot size level

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic fast hash in [0, 1) */
function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Computes exact anatomical upper and lower eyelid Y curves for a given X
 * inside an almond eye aperture.
 */
function getEyeLidCurves(
  eye: EyeLandmark,
  x: number,
  blink: number
): {
  insideX: boolean;
  u: number;
  upperOpenY: number;
  lowerY: number;
  upperLiveY: number;
  cornerTaper: number;
} {
  if (x < eye.leftX - 2 || x > eye.rightX + 2) {
    return {
      insideX: false,
      u: 0,
      upperOpenY: eye.centerY,
      lowerY: eye.centerY,
      upperLiveY: eye.centerY,
      cornerTaper: 0,
    };
  }

  // Normalized coordinate along horizontal eye width: -1 (left corner) .. +1 (right corner)
  const u = clamp((x - eye.centerX) / eye.rx, -1, 1);
  const arch = Math.sqrt(Math.max(0, 1 - u * u));
  // Slight natural tilt between left and right corners
  const baselineY = eye.leftY + ((u + 1) * 0.5) * (eye.rightY - eye.leftY);

  const upperSpan = baselineY - eye.upperY;
  const lowerSpan = eye.lowerY - baselineY;

  // Natural human almond: upper lid peaks slightly fuller toward the center-outer third
  const upperShape = Math.pow(arch, 0.84);
  const lowerShape = Math.pow(arch, 1.08);

  const upperOpenY = baselineY - upperSpan * upperShape;
  const lowerY = baselineY + lowerSpan * lowerShape;

  // As blink progresses 0 -> 1, upper eyelid descends smoothly to meet slightly raised lower lid
  const lowerBlinkLift = blink * lowerSpan * 0.16 * lowerShape;
  const effectiveLowerY = lowerY - lowerBlinkLift;
  const upperLiveY = upperOpenY + (effectiveLowerY - upperOpenY) * blink;

  const cornerTaper = smoothstep(0.0, 0.18, arch);

  return {
    insideX: true,
    u,
    upperOpenY,
    lowerY: effectiveLowerY,
    upperLiveY,
    cornerTaper,
  };
}

export class PortraitDotEngine {
  public readonly width = PORTRAIT_WIDTH;
  public readonly height = PORTRAIT_HEIGHT;

  private origLum: Float32Array | null = null;
  private origImage: HTMLImageElement | null = null;
  private leftEyeCache: EyeCache | null = null;
  private rightEyeCache: EyeCache | null = null;

  private dots: DotPoint[] = [];
  private activePattern: DotPatternId = 'hex';
  private activeSpacing = 4.0;

  private spriteSheet: HTMLCanvasElement | null = null;
  private spritePalette: PaletteId | null = null;

  public isLoaded = false;

  public async load(): Promise<void> {
    if (this.isLoaded) return;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = PORTRAIT_IMAGE_URL;

    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
    });

    this.origImage = img;

    const off = document.createElement('canvas');
    off.width = this.width;
    off.height = this.height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Unable to initialize offscreen 2D canvas');

    ctx.drawImage(img, 0, 0, this.width, this.height);
    const { data } = ctx.getImageData(0, 0, this.width, this.height);

    const lum = new Float32Array(this.width * this.height);
    for (let i = 0; i < lum.length; i++) {
      const idx = i * 4;
      lum[i] = data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
    }
    this.origLum = lum;

    this.leftEyeCache = this.buildEyeCache(LEFT_EYE);
    this.rightEyeCache = this.buildEyeCache(RIGHT_EYE);
    this.rebuildDots(this.activeSpacing, this.activePattern);
    this.isLoaded = true;
  }

  public getOriginalImage(): HTMLImageElement | null {
    return this.origImage;
  }

  public getDotCount(): number {
    return this.dots.length;
  }

  private sampleBilinear(x: number, y: number): number {
    const lum = this.origLum;
    if (!lum) return 245;
    const cx = clamp(x, 0, this.width - 1.001);
    const cy = clamp(y, 0, this.height - 1.001);
    const x0 = cx | 0;
    const y0 = cy | 0;
    const fx = cx - x0;
    const fy = cy - y0;
    const row0 = y0 * this.width;
    const row1 = (y0 + 1) * this.width;
    const v00 = lum[row0 + x0];
    const v10 = lum[row0 + x0 + 1];
    const v01 = lum[row1 + x0];
    const v11 = lum[row1 + x0 + 1];
    const top = v00 + (v10 - v00) * fx;
    const bot = v01 + (v11 - v01) * fx;
    return top + (bot - top) * fy;
  }

  private sampleBoxMean(box: { x0: number; x1: number; y0: number; y1: number }, percentile = 0.65): number {
    const vals: number[] = [];
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        vals.push(this.sampleBilinear(x, y));
      }
    }
    vals.sort((a, b) => a - b);
    const idx = Math.min(vals.length - 1, Math.floor(vals.length * percentile));
    return vals[idx] ?? 185;
  }

  private buildEyeCache(eye: EyeLandmark): EyeCache {
    const scleraLum = this.sampleBoxMean(eye.scleraSample, 0.72);
    const lidSkinLum = this.sampleBoxMean(eye.lidSkinSample, 0.58);

    const irisHalf = Math.ceil(eye.irisRadius + 3);
    const irisGridSize = irisHalf * 2 + 1;
    const irisLum = new Float32Array(irisGridSize * irisGridSize);
    const irisAlpha = new Float32Array(irisGridSize * irisGridSize);

    for (let dy = -irisHalf; dy <= irisHalf; dy++) {
      for (let dx = -irisHalf; dx <= irisHalf; dx++) {
        const dist = Math.hypot(dx, dy);
        const gi = (dy + irisHalf) * irisGridSize + (dx + irisHalf);
        const sx = eye.irisX + dx;
        const sy = eye.irisY + dy;

        // Sample original iris pixel; outside the upper/lower lid in the source photo,
        // mirror gently from the visible inner iris ring so full circular iris stays crisp when looking down
        let sampleY = sy;
        const curves = getEyeLidCurves(eye, sx, 0);
        if (sampleY < curves.upperOpenY + 1.5) {
          sampleY = curves.upperOpenY + 1.5 + (curves.upperOpenY + 1.5 - sampleY) * 0.35;
        } else if (sampleY > curves.lowerY - 1.0) {
          sampleY = curves.lowerY - 1.0 - (sampleY - (curves.lowerY - 1.0)) * 0.35;
        }

        const raw = this.sampleBilinear(sx, sampleY);
        // Subtle limbal ring definition around the outer iris boundary for lifelike clarity in dot form
        const limbal = Math.exp(-Math.pow((dist - (eye.irisRadius - 1.2)) / 1.7, 2)) * 18;
        const pupilCore = Math.exp(-Math.pow(dist / (eye.irisRadius * 0.42), 2)) * 14;
        irisLum[gi] = clamp(raw - limbal - pupilCore, 12, 235);

        // Soft feather at outer edge of iris
        irisAlpha[gi] = 1 - smoothstep(eye.irisRadius - 1.6, eye.irisRadius + 1.4, dist);
      }
    }

    return {
      landmark: eye,
      scleraLum,
      lidSkinLum,
      irisGridSize,
      irisHalf,
      irisLum,
      irisAlpha,
    };
  }

  public rebuildDots(spacing: number, pattern: DotPatternId): void {
    if (!this.origLum) return;
    this.activeSpacing = spacing;
    this.activePattern = pattern;

    const dots: DotPoint[] = [];
    const pad = 4;
    const rowStep = pattern === 'hex' ? spacing * 0.8660254 : spacing;
    let rowIdx = 0;

    for (let y = pad; y <= this.height - pad; y += rowStep) {
      const xOffset = pattern === 'hex' && (rowIdx & 1) === 1 ? spacing * 0.5 : 0;
      let colIdx = 0;
      for (let x = pad + xOffset; x <= this.width - pad; x += spacing) {
        let px = x;
        let py = y;

        if (pattern === 'organic') {
          const jx = (hash2(colIdx, rowIdx) - 0.5) * spacing * 0.48;
          const jy = (hash2(rowIdx + 17, colIdx + 31) - 0.5) * spacing * 0.48;
          px = clamp(x + jx, 2, this.width - 2);
          py = clamp(y + jy, 2, this.height - 2);
        }

        const baseLum = this.sampleBilinear(px, py);

        // Classify dot into eye / face-expression / static zone for high-speed updates
        let zone = 0;
        if (
          px >= LEFT_EYE.leftX - 8 &&
          px <= LEFT_EYE.rightX + 8 &&
          py >= LEFT_EYE.upperY - 12 &&
          py <= LEFT_EYE.lowerY + 8
        ) {
          zone = 2;
        } else if (
          px >= RIGHT_EYE.leftX - 8 &&
          px <= RIGHT_EYE.rightX + 8 &&
          py >= RIGHT_EYE.upperY - 12 &&
          py <= RIGHT_EYE.lowerY + 8
        ) {
          zone = 3;
        } else if (px >= 205 && px <= 445 && py >= 250 && py <= 475) {
          zone = 1;
        }

        // Subtle vertical breathing weight concentrated gently on lower sweater/shoulders
        const breathWeight = smoothstep(500, 660, py) * 0.85 + smoothstep(380, 520, py) * 0.15;

        // Deterministic gentle scatter vector for opening dot-formation entrance
        const angle = hash2(colIdx * 1.3, rowIdx * 2.1) * Math.PI * 2;
        const dist = (18 + hash2(rowIdx * 3.7, colIdx * 1.9) * 58) * (1 - baseLum / 290);
        const phase = hash2(colIdx * 0.7 + 9, rowIdx * 1.1 + 5);

        dots.push({
          x: px,
          y: py,
          baseLum,
          scatterX: Math.cos(angle) * dist,
          scatterY: Math.sin(angle) * dist,
          phase,
          zone,
          breathWeight,
        });

        colIdx++;
      }
      rowIdx++;
    }

    this.dots = dots;
  }

  private ensureSpriteSheet(paletteId: PaletteId): HTMLCanvasElement {
    if (this.spriteSheet && this.spritePalette === paletteId) {
      return this.spriteSheet;
    }

    const pal = PALETTES[paletteId];
    const [r, g, b] = pal.dotColor;

    const canvas = document.createElement('canvas');
    canvas.width = SPRITE_CELL * SPRITE_LEVELS;
    canvas.height = SPRITE_CELL;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create dot sprite atlas');

    const half = SPRITE_CELL * 0.5;
    const maxRadius = SPRITE_CELL * 0.44;

    for (let i = 0; i < SPRITE_LEVELS; i++) {
      const t = i / (SPRITE_LEVELS - 1); // 0 = smallest whisper dot, 1 = deepest ink dot
      const radius = 0.6 + t * (maxRadius - 0.6);
      // Slight optical alpha taper on tiny dots makes midtones look extraordinarily velvety
      const alpha = pal.isLightGround
        ? 0.24 + Math.pow(t, 0.72) * 0.76
        : 0.20 + Math.pow(t, 0.78) * 0.80;

      const cx = i * SPRITE_CELL + half;
      const cy = half;

      // Soft anti-aliased radial edge for silky ink-on-paper / pearl-on-obsidian finish
      const grad = ctx.createRadialGradient(cx, cy, radius * 0.55, cx, cy, radius);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.84, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.94).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    this.spriteSheet = canvas;
    this.spritePalette = paletteId;
    return canvas;
  }

  /**
   * Evaluates pixel-preserving luminance inside one eye with smooth blinking,
   * iris gaze shifting, upper-lid shadow, and natural corneal catchlight.
   */
  private evaluateEyeLuminance(
    cache: EyeCache,
    x: number,
    y: number,
    expr: ExpressionState,
    origVal: number
  ): number {
    const eye = cache.landmark;
    const lid = getEyeLidCurves(eye, x, expr.blink);
    if (!lid.insideX) return origVal;

    // 1. Subtle eyelid crease shadow pull when closing
    if (y < lid.upperOpenY - 3.2) {
      // Soft skin stretch directly above upper lid during blink
      const distAbove = lid.upperOpenY - 3.2 - y;
      if (distAbove < 7 && expr.blink > 0.02) {
        const pull = Math.exp(-Math.pow(distAbove / 3.8, 2)) * expr.blink * 2.2 * lid.cornerTaper;
        return this.sampleBilinear(x, y - pull);
      }
      return origVal;
    }

    // Outside vertical aperture bounds
    if (y > lid.lowerY + 2.5) return origVal;

    // Expand upper mask slightly upward during blink so the original upper lash line
    // smoothly becomes clean eyelid skin as the live lash curtain descends downward
    const blinkTopExpand = smoothstep(0.05, 0.35, expr.blink) * 2.4;
    const topMask = smoothstep(
      lid.upperOpenY - 1.4 - blinkTopExpand,
      lid.upperOpenY + 0.9 - blinkTopExpand * 0.65,
      y
    );
    const botMask = 1 - smoothstep(lid.lowerY - 1.2, lid.lowerY + 1.5, y);
    const apertureMask = topMask * botMask * lid.cornerTaper;

    // Calculate amount of active eye animation (at 0, blend 100% back to exact original photo!)
    const activity = clamp(
      Math.hypot(expr.gazeX, expr.gazeY) * 1.6 + expr.blink * 2.0,
      0,
      1
    );

    if (apertureMask <= 0.005 || activity <= 0.005) {
      return origVal;
    }

    // 2. If this pixel is covered by the descending upper eyelid during blink / downward droop:
    const lashBandHalf = 1.9;
    if (y < lid.upperLiveY + lashBandHalf) {
      // Natural eyelid skin sampled from her actual upper lid + gentle dome shading
      const lidRatio = clamp(
        (y - (lid.upperOpenY - blinkTopExpand)) /
          Math.max(1.5, lid.upperLiveY - (lid.upperOpenY - blinkTopExpand)),
        0,
        1
      );
      // Gentle dome highlight across closed eyelid and soft natural crease shading near top
      const domeShading = Math.sin(lidRatio * Math.PI) * 11 - (1 - lidRatio) * 10;
      const skinSource = this.sampleBilinear(x, eye.upperY - 6.5 + lidRatio * 3.5);
      let lidColor = cache.lidSkinLum * 0.62 + skinSource * 0.38 + domeShading;

      // Crisp curved dark eyelash rim along the live leading edge of the closing eyelid
      const distToLash = Math.abs(y - lid.upperLiveY);
      const lashStrength =
        Math.exp(-Math.pow(distToLash / 1.5, 2)) *
        (0.68 + 0.32 * lid.cornerTaper) *
        (0.72 + 0.28 * Math.min(1, expr.blink * 1.4));
      lidColor = lidColor * (1 - lashStrength) + 30 * lashStrength;

      const lidFade = apertureMask * smoothstep(0.01, 0.14, expr.blink);
      if (y <= lid.upperLiveY - 0.35) {
        return origVal * (1 - lidFade) + lidColor * lidFade;
      }

      // Just below the lash line: blend lash shadow over the eyeball below
      const coverAlpha =
        (1 - smoothstep(lid.upperLiveY - 0.7, lid.upperLiveY + lashBandHalf, y)) * lidFade;
      const isPureBlink = Math.abs(expr.gazeX) < 0.005 && Math.abs(expr.gazeY) < 0.005;
      const eyeballLum = isPureBlink
        ? origVal
        : this.computeEyeballLuminance(cache, x, y, expr, lid);
      return eyeballLum * (1 - coverAlpha) + lidColor * coverAlpha;
    }

    // 3. Exposed eyeball interior below the descending eyelid
    const isPureBlink = Math.abs(expr.gazeX) < 0.005 && Math.abs(expr.gazeY) < 0.005;
    if (isPureBlink) {
      // Preserve 100% untouched original eye pixels with a whisper-soft cast shadow just under the moving lashes
      const distBelowLash = Math.max(0, y - lid.upperLiveY);
      const castShadow = Math.exp(-distBelowLash / 2.6) * 18 * expr.blink * apertureMask;
      return clamp(origVal - castShadow, 12, 248);
    }

    const eyeballLum = this.computeEyeballLuminance(cache, x, y, expr, lid);

    // Subtle soft lower-lash rim preservation
    const lowerRimDarken = Math.exp(-Math.pow((y - lid.lowerY) / 1.5, 2)) * 22 * lid.cornerTaper;
    const finalEye = clamp(eyeballLum - lowerRimDarken, 14, 245);

    const blend = apertureMask * smoothstep(0.0, 0.25, activity);
    return origVal * (1 - blend) + finalEye * blend;
  }

  private computeEyeballLuminance(
    cache: EyeCache,
    x: number,
    y: number,
    expr: ExpressionState,
    lid: ReturnType<typeof getEyeLidCurves>
  ): number {
    const eye = cache.landmark;

    // Natural sclera base with subtle anatomical corner shading & upper-lid shadow
    const cornerShade = (1 - Math.sqrt(Math.max(0, 1 - lid.u * lid.u))) * 34;
    const upperCastShadow = Math.exp(-Math.max(0, y - lid.upperLiveY) / 3.4) * 32;
    let lum = clamp(cache.scleraLum - cornerShade - upperCastShadow, 95, 232);

    // Compute smooth, anatomically bounded iris center offset
    const shiftX =
      expr.gazeX >= 0
        ? expr.gazeX * eye.maxShiftRight
        : expr.gazeX * eye.maxShiftLeft;
    const shiftY =
      expr.gazeY >= 0
        ? expr.gazeY * eye.maxShiftDown
        : expr.gazeY * eye.maxShiftUp;

    const liveIrisX = eye.irisX + shiftX;
    const liveIrisY = eye.irisY + shiftY;

    const dx = x - liveIrisX;
    const dy = y - liveIrisY;

    // Sample her real extracted iris template
    if (Math.abs(dx) <= cache.irisHalf - 0.5 && Math.abs(dy) <= cache.irisHalf - 0.5) {
      const gx = dx + cache.irisHalf;
      const gy = dy + cache.irisHalf;
      const ix = gx | 0;
      const iy = gy | 0;
      const fx = gx - ix;
      const fy = gy - iy;
      const size = cache.irisGridSize;
      const r0 = iy * size + ix;
      const r1 = (iy + 1) * size + ix;

      const sampleIris =
        (cache.irisLum[r0] * (1 - fx) + cache.irisLum[r0 + 1] * fx) * (1 - fy) +
        (cache.irisLum[r1] * (1 - fx) + cache.irisLum[r1 + 1] * fx) * fy;

      const alpha =
        (cache.irisAlpha[r0] * (1 - fx) + cache.irisAlpha[r0 + 1] * fx) * (1 - fy) +
        (cache.irisAlpha[r1] * (1 - fx) + cache.irisAlpha[r1 + 1] * fx) * fy;

      // Apply slight upper-lid cast shadow across the top edge of the iris too
      const shadedIris = clamp(sampleIris - upperCastShadow * 0.55, 14, 230);
      lum = lum * (1 - alpha) + shadedIris * alpha;

      // Delicate, lifelike corneal catchlight pinpoint (gives immediate spark of life!)
      const catchX = liveIrisX - eye.irisRadius * 0.28 + shiftX * 0.08;
      const catchY = liveIrisY - eye.irisRadius * 0.24 + shiftY * 0.08;
      const catchDist = Math.hypot(x - catchX, y - catchY);
      if (catchDist < 2.6 && y > lid.upperLiveY + 1.2) {
        const spark = Math.exp(-Math.pow(catchDist / 1.35, 2)) * 92 * (1 - expr.blink * 0.85);
        lum = clamp(lum + spark, 14, 240);
      }
    }

    return lum;
  }

  /**
   * Computes a whisper-subtle C2 Gaussian micro-expression displacement
   * (strictly <= 2.2px) so her smile & eyebrows breathe with life while
   * keeping her exact facial structure 100% unchanged.
   */
  private evaluateFaceLuminance(x: number, y: number, expr: ExpressionState): number {
    let sx = x;
    let sy = y;

    const smile = expr.smile;
    const brow = expr.brow;

    // 1. Subtle Duchenne mouth corner lift (pulling source slightly downward/inward lifts corners up/out!)
    if (Math.abs(smile) > 0.01 && y > 385 && y < 470 && x > 255 && x < 415) {
      const ml = FACE_EXPRESSION_POINTS.mouthLeft;
      const mr = FACE_EXPRESSION_POINTS.mouthRight;
      const dL2 = (x - ml.x) * (x - ml.x) + (y - ml.y) * (y - ml.y);
      const dR2 = (x - mr.x) * (x - mr.x) + (y - mr.y) * (y - mr.y);
      const inv2Sig2 = 1 / (2 * 17 * 17);
      const wL = Math.exp(-dL2 * inv2Sig2);
      const wR = Math.exp(-dR2 * inv2Sig2);

      // Gentle 1.9px lift & 1.1px outward warmth at corners
      sy += (wL + wR) * smile * 1.95;
      sx += (wL - wR) * smile * 1.1;
    }

    // 2. Subtle cheek apple warmth beneath the eyes during warm smile
    if (Math.abs(smile) > 0.05 && y > 322 && y < 380 && x > 230 && x < 425) {
      const cl = FACE_EXPRESSION_POINTS.cheekLeft;
      const cr = FACE_EXPRESSION_POINTS.cheekRight;
      const inv2Sig2 = 1 / (2 * 22 * 22);
      const wC =
        Math.exp(-((x - cl.x) ** 2 + (y - cl.y) ** 2) * inv2Sig2) +
        Math.exp(-((x - cr.x) ** 2 + (y - cr.y) ** 2) * inv2Sig2);
      sy += wC * smile * 0.85;
    }

    // 3. Whisper-soft eyebrow poise (lifts gently on front gaze/smile, relaxes slightly looking down)
    if (Math.abs(brow) > 0.01 && y > 256 && y < 302 && x > 218 && x < 432) {
      const bl = FACE_EXPRESSION_POINTS.browLeft;
      const br = FACE_EXPRESSION_POINTS.browRight;
      const wBL = Math.exp(-(((x - bl.x) / 34) ** 2 + ((y - bl.y) / 11) ** 2));
      const wBR = Math.exp(-(((x - br.x) / 28) ** 2 + ((y - br.y) / 11) ** 2));
      sy += (wBL + wBR) * brow * 1.35;
    }

    return this.sampleBilinear(sx, sy);
  }

  /**
   * Renders the full dot portrait onto the target Canvas 2D context at high DPI.
   */
  public render(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    options: {
      paletteId: PaletteId;
      dotSizeScale: number; // 0.72 .. 1.35
      expr: ExpressionState;
      introProgress: number; // 0 (scattered) -> 1 (fully assembled)
      timeSec: number;
      compareRatio: number; // 0 (pure dots) .. 1 (original sketch split curtain)
      loupe?: { active: boolean; normX: number; normY: number };
    }
  ): void {
    if (!this.isLoaded || !this.origLum) return;

    const pal = PALETTES[options.paletteId];
    const sprite = this.ensureSpriteSheet(options.paletteId);

    // Clear canvas with gallery paper / obsidian ground
    ctx.fillStyle = pal.paperBg;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const scaleX = canvasWidth / this.width;
    const scaleY = canvasHeight / this.height;
    const scale = Math.min(scaleX, scaleY);

    // Base rendered dot diameter proportional to spacing and user's dot-size preference
    const maxDotDrawSize = this.activeSpacing * scale * 1.18 * options.dotSizeScale;
    const intro = clamp(options.introProgress, 0, 1);

    const dots = this.dots;
    const len = dots.length;
    const expr = options.expr;
    const breathShift = expr.breath * 0.65;

    for (let i = 0; i < len; i++) {
      const d = dots[i];

      // Determine pixel luminance (fast static path for hair/sweater/background, dynamic for eyes/face)
      let lum = d.baseLum;
      if (d.zone === 2 && this.leftEyeCache) {
        const warped = this.evaluateFaceLuminance(d.x, d.y, expr);
        lum = this.evaluateEyeLuminance(this.leftEyeCache, d.x, d.y, expr, warped);
      } else if (d.zone === 3 && this.rightEyeCache) {
        const warped = this.evaluateFaceLuminance(d.x, d.y, expr);
        lum = this.evaluateEyeLuminance(this.rightEyeCache, d.x, d.y, expr, warped);
      } else if (d.zone === 1) {
        lum = this.evaluateFaceLuminance(d.x, d.y, expr);
      }

      // Convert luminance to dot visual weight (0..1)
      // On light archival paper: darker pixels -> larger, richer ink dots (100% faithful to pencil sketch)
      // On dark obsidian/sepia: balanced tonal mapping so portrait reads cleanly with luminous highlights AND crisp eyes/hair!
      let weight: number;
      if (pal.isLightGround) {
        // Gentle tonal curve preserves delicate facial skin shading & crisp dark hair/eyes
        const darkness = clamp((246 - lum) / 232, 0, 1);
        weight = Math.pow(darkness, 0.88);
      } else {
        // Luminous chiaroscuro stipple on dark ground: keep face, hair highlights, bow, and sweater glowing
        // while gently fading the bright white outer paper corners into velvet obsidian
        const brightness = clamp((lum - 16) / 228, 0, 1);
        const vx = (d.x - 305) / 265;
        const vy = (d.y - 445) / 365;
        const edgeDist = Math.hypot(vx, vy);
        const vignette = 1 - smoothstep(0.68, 1.32, edgeDist) * 0.78;
        // Also softly quiet pure paper highlights in the upper background above her shoulders
        const upperBgSuppress =
          d.y < 460 && lum > 224 ? 1 - smoothstep(224, 246, lum) * smoothstep(0.45, 0.95, edgeDist) * 0.65 : 1;
        weight = Math.pow(brightness, 1.04) * vignette * upperBgSuppress;
      }

      // Skip virtually invisible background specks
      if (weight < 0.025) continue;

      // Compute final canvas position (with graceful intro assembly & gentle living breath)
      let drawX = d.x;
      let drawY = d.y - d.breathWeight * breathShift;

      if (intro < 0.999) {
        // Stagger each dot's settle window slightly by its vertical sweep & phase
        const stagger = (d.y / this.height) * 0.34 + d.phase * 0.22;
        const localT = clamp((intro * 1.56 - stagger) / 1.0, 0, 1);
        const ease = 1 - Math.pow(1 - localT, 3);
        const rem = 1 - ease;
        drawX += d.scatterX * rem;
        drawY += d.scatterY * rem;
        weight *= 0.25 + 0.75 * ease;
      }

      const cx = drawX * scale;
      const cy = drawY * scale;

      const level = Math.min(
        SPRITE_LEVELS - 1,
        Math.max(0, Math.round(weight * (SPRITE_LEVELS - 1)))
      );

      // Size scales subtly with level as well as sprite radius so darks cluster richly and highlights stay airy
      const drawDim = maxDotDrawSize * (0.42 + 0.58 * (level / (SPRITE_LEVELS - 1)));
      const halfDim = drawDim * 0.5;

      ctx.drawImage(
        sprite,
        level * SPRITE_CELL,
        0,
        SPRITE_CELL,
        SPRITE_CELL,
        cx - halfDim,
        cy - halfDim,
        drawDim,
        drawDim
      );
    }

    // Optional original sketch split-curtain comparison overlay
    if (options.compareRatio > 0.005 && this.origImage) {
      const splitX = Math.round(canvasWidth * clamp(options.compareRatio, 0, 1));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, canvasHeight);
      ctx.clip();
      ctx.drawImage(this.origImage, 0, 0, canvasWidth, canvasHeight);
      ctx.restore();

      // Subtle hairline divider line at split seam
      ctx.save();
      ctx.strokeStyle = pal.isLightGround ? 'rgba(24, 21, 19, 0.55)' : 'rgba(243, 238, 229, 0.65)';
      ctx.lineWidth = Math.max(1, scale * 1.2);
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, canvasHeight);
      ctx.stroke();
      ctx.restore();
    }

    // Optional circular optical loupe (2.4x magnification to inspect individual dots cleanly!)
    if (options.loupe?.active && options.compareRatio < 0.05) {
      this.renderOpticalLoupe(ctx, canvasWidth, canvasHeight, options.loupe.normX, options.loupe.normY, pal);
    }
  }

  private renderOpticalLoupe(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    normX: number,
    normY: number,
    pal: PaletteConfig
  ): void {
    const cx = normX * canvasWidth;
    const cy = normY * canvasHeight;
    const radius = Math.min(canvasWidth, canvasHeight) * 0.14;
    const zoom = 2.4;

    // Snapshot a small patch around cursor from the current canvas
    const srcHalf = radius / zoom;
    const sx = clamp(cx - srcHalf, 0, canvasWidth - srcHalf * 2);
    const sy = clamp(cy - srcHalf, 0, canvasHeight - srcHalf * 2);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.shadowColor = 'rgba(0,0,0,0.22)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = pal.paperBg;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.clip();
    ctx.drawImage(
      ctx.canvas,
      sx,
      sy,
      srcHalf * 2,
      srcHalf * 2,
      cx - radius,
      cy - radius,
      radius * 2,
      radius * 2
    );
    ctx.restore();

    // Fine precision lens rim
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = pal.isLightGround ? 'rgba(24, 21, 19, 0.35)' : 'rgba(243, 238, 229, 0.45)';
    ctx.lineWidth = Math.max(1.5, canvasWidth * 0.0022);
    ctx.stroke();
    ctx.restore();
  }
}
