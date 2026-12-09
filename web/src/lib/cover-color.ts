import { useEffect, useState } from "react";

/**
 * The cover's main colour, made into a panel colour that white and dark text both
 * read well on (as Spotify does for its lyrics). Vivid pixels count for more than
 * greys, so a red cover on a white background still gives red. null until loaded,
 * and for covers the browser may not read (no CORS).
 */
export function useCoverColor(url: string | null | undefined) {
  const [found, setFound] = useState<{ url: string; color: string | null } | null>(null);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => alive && setFound({ url, color: panelColor(img) });
    img.onerror = () => alive && setFound({ url, color: null });
    img.src = url;
    return () => {
      alive = false;
    };
  }, [url]);

  return url && found?.url === url ? found.color : null;
}

function panelColor(img: HTMLImageElement): string | null {
  try {
    const n = 32;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = n;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, n, n);
    const px = g.getImageData(0, 0, n, n).data;
    // Weighted hue histogram: 24 bins, each pixel weighted by its saturation.
    const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let grey = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [r, gr, b] = [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
      const [h, s, l] = toHsl(r, gr, b);
      const w = s * (1 - Math.abs(l - 0.5) * 1.6);
      if (w < 0.08) {
        grey++;
        continue;
      }
      const bin = bins[Math.floor(h * 24) % 24];
      bin.w += w;
      bin.r += r * w;
      bin.g += gr * w;
      bin.b += b * w;
    }
    const best = bins.reduce((a, c) => (c.w > a.w ? c : a));
    // Almost no colour in the cover: a neutral slate, as Spotify does for greyscale art.
    if (best.w < 6 || best.w < grey * 0.01) return "hsl(220 8% 30%)";
    const [h, s] = toHsl(best.r / best.w, best.g / best.w, best.b / best.w);
    const sat = Math.min(0.72, Math.max(0.38, s));
    // Yellows and greens look light at the same lightness: take them a little darker.
    const light = h > 0.1 && h < 0.45 ? 0.32 : 0.38;
    return `hsl(${Math.round(h * 360)} ${Math.round(sat * 100)}% ${Math.round(light * 100)}%)`;
  } catch {
    return null; // a cover without CORS taints the canvas
  }
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
