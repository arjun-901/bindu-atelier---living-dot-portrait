import { useEffect, useRef } from 'react';
import {
  PORTRAIT_HEIGHT,
  PORTRAIT_WIDTH,
  type ExpressionState,
} from '../engine/landmarks';
import { PALETTES, PortraitDotEngine } from '../engine/portraitEngine';

const BLINK_PERIOD_SEC = 7.0;

function smootherstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * Computes a slow, silky-smooth eyelid blink once every 7 seconds (no left/right movement).
 */
function evaluateGentleBlink(elapsedSec: number): number {
  const phase = elapsedSec % BLINK_PERIOD_SEC;
  // Unhurried, serene blink every 7s:
  // ~0.42s gentle close, ~0.08s soft rest closed, ~0.55s gentle opening
  const blinkStart = 5.45;
  const closeEnd = 5.87;
  const openStart = 5.95;
  const blinkEnd = 6.50;

  if (phase <= blinkStart || phase >= blinkEnd) {
    return 0;
  }

  if (phase < closeEnd) {
    const t = (phase - blinkStart) / (closeEnd - blinkStart);
    return smootherstep(t) * 0.94;
  }

  if (phase <= openStart) {
    return 0.94;
  }

  const t = (phase - openStart) / (blinkEnd - openStart);
  return (1 - smootherstep(t)) * 0.94;
}

export function DotPortraitCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const engine = new PortraitDotEngine();
    const paletteId = 'archival';
    const pal = PALETTES[paletteId];

    // Fill initial paper background cleanly while image loads
    ctx.fillStyle = pal.paperBg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };

    resizeCanvas();
    const ro = new ResizeObserver(resizeCanvas);
    ro.observe(canvas);

    engine
      .load()
      .then(() => {
        if (cancelled) return;
        engine.rebuildDots(3.8, 'hex');

        const startTs = performance.now();
        let smoothedBlink = 0;
        let lastTs = startTs;

        const expr: ExpressionState = {
          gazeX: 0,
          gazeY: 0,
          blink: 0,
          smile: 0,
          brow: 0,
          breath: 0,
        };

        const renderFrame = (now: number) => {
          if (cancelled) return;
          const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
          lastTs = now;

          const elapsed = (now - startTs) / 1000;
          const targetBlink = evaluateGentleBlink(elapsed);

          // Silky low-pass damping for ultra-soft, unhurried eyelid motion
          const alpha = 1 - Math.exp(-dt * 11);
          smoothedBlink += (targetBlink - smoothedBlink) * alpha;
          expr.blink = smoothedBlink;

          if (canvas.width > 0 && canvas.height > 0) {
            engine.render(ctx, canvas.width, canvas.height, {
              paletteId,
              dotSizeScale: 1.04,
              expr,
              introProgress: 1,
              timeSec: elapsed,
              compareRatio: 0,
            });
          }

          rafId = requestAnimationFrame(renderFrame);
        };

        rafId = requestAnimationFrame(renderFrame);
      })
      .catch(() => {
        // Keep clean background if image load fails
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Dot portrait with gentle blinking eyelids every two seconds"
      className="block select-none"
      style={{
        width: `min(94vw, calc(94dvh * ${PORTRAIT_WIDTH} / ${PORTRAIT_HEIGHT}))`,
        height: `min(94dvh, calc(94vw * ${PORTRAIT_HEIGHT} / ${PORTRAIT_WIDTH}))`,
      }}
    />
  );
}
