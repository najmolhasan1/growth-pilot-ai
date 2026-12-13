export type PredictiveArcMode = "dark" | "light" | "auto";

export type PredictiveArcOptions = {
  mode: PredictiveArcMode;
  speed: number;
  spacing: number;
  dotSize: number;
  archHeight: number;
  thickness: number;
  brightness: number;
  hue: number;
  saturation: number;
};

export const PREDICTIVE_ARC_DEFAULTS: PredictiveArcOptions = {
  mode: "dark",
  speed: 1,
  spacing: 5,
  dotSize: 6,
  archHeight: 0.7,
  thickness: 1,
  brightness: 1,
  hue: 0,
  saturation: 1,
};

function resolveMode(mode: PredictiveArcOptions["mode"] | number | string | undefined): "dark" | "light" {
  if (mode === "light" || mode === 1 || mode === "1") return "light";
  if (mode === "auto" && typeof document !== "undefined") {
    return document.documentElement.classList.contains("dark") ? "dark" : "light";
  }
  return "dark";
}

export function createPredictiveArcRenderer(
  canvas: HTMLCanvasElement,
  getOptions: () => PredictiveArcOptions,
) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return null;
  let width = 1;
  let height = 1;
  let time = 0;

  const resize = (nextWidth: number, nextHeight: number) => {
    width = Math.max(1, nextWidth);
    height = Math.max(1, nextHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  };

  const render = () => {
    const options = getOptions();
    const mode = resolveMode(options.mode);
    const isLight = mode === "light";
    context.fillStyle = isLight ? "#fafafa" : "#030303";
    context.fillRect(0, 0, width, height);
    time += 0.015 * options.speed;

    const centerX = width / 2;
    const isMobile = width < 640;
    const archPeakY = isMobile ? Math.min(height * 0.35, 230) : height * 0.35;
    const archWidth = isMobile ? Math.max(width * 1.6, 620) : width * 1.5;
    const archHeight = isMobile ? Math.min(height * options.archHeight, 380) : height * options.archHeight;
    context.globalCompositeOperation = isLight ? "source-over" : "lighter";

    for (let x = 0; x < width; x += options.spacing) {
      const normX = (x - centerX) / (archWidth / 2);
      const curveY = archPeakY + normX * normX * archHeight;
      for (let y = 0; y < height; y += options.spacing) {
        const distanceToCurve = Math.abs(y - curveY);
        const thickness = (140 + (1 - Math.abs(normX)) * 80) * options.thickness;
        if (distanceToCurve >= thickness) continue;
        let intensity = 1 - distanceToCurve / thickness;
        const waveX = Math.sin(x * 0.015 + time);
        const waveY = Math.cos(y * 0.02 + time);
        intensity = intensity * 0.7 + waveX * waveY * 0.3 * intensity;
        intensity *= Math.max(0, 1 - Math.pow(Math.abs(normX), 2.5));
        if (intensity <= 0.02) continue;

        if (isLight) {
          // Warm coral-orange to sunset-amber dots faded softly via alpha (avoids dark/black low-intensity dots)
          const t = Math.min(1, Math.max(0, (intensity - 0.15) / 0.85));
          const lr = Math.round(255);
          const lg = Math.round(85 + t * 53);
          const lb = Math.round(51 - t * 41);
          const alpha = Math.min(0.82, Math.pow(intensity, 0.8) * 0.72 * options.brightness);
          context.fillStyle = `rgba(${lr}, ${lg}, ${lb}, ${alpha.toFixed(3)})`;
        } else {
          const r = Math.min(255, 60 * intensity + 100 * Math.pow(intensity, 3));
          const g = Math.min(255, 20 * intensity + 60 * Math.pow(intensity, 4));
          const b = Math.min(255, 120 * intensity + 135 * Math.pow(intensity, 2));
          let dr = r;
          let dg = g;
          let db = b;
          if (intensity > 0.7) {
            const coreBoost = (intensity - 0.7) * 2.0;
            dr = Math.min(255, dr + 60 * coreBoost);
            dg = Math.min(255, dg + 30 * coreBoost);
            db = Math.min(255, db + 45 * coreBoost);
          }
          context.fillStyle = `rgb(${Math.floor(dr * options.brightness)}, ${Math.floor(dg * options.brightness)}, ${Math.floor(db * options.brightness)})`;
        }
        context.fillRect(x, y, options.dotSize * intensity, options.dotSize * intensity);
      }
    }
    context.globalCompositeOperation = "source-over";
  };

  return { resize, render };
}
