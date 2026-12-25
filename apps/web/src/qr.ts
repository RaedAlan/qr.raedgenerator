import type { Design } from "@smart-qr/shared";

export function staticTarget(text: string) {
  const value = text.trim();
  if (!/^https?:\/\/[^/\\?#\s]/i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return "";
  try {
    const url = new URL(value);
    // Preserve the exact input, including fragments, escaping and trailing slash choices.
    if (!url.username && !url.password && new TextEncoder().encode(value).length <= 2048) return value;
  } catch {
    return "";
  }
  return "";
}

function luminance(hex: string) {
  return [0.2126, 0.7152, 0.0722].reduce((total, weight, index) => {
    const start = index * 2 + 1;
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return total + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
}

export function scanRisk({ foreground, background }: Design) {
  return (luminance(background) + 0.05) / (luminance(foreground) + 0.05) < 4.5;
}

// Both files come from the displayed matrix. Rasterize at an integer number of pixels per module.
export async function download(svg: SVGSVGElement, format: "PNG" | "SVG") {
  const source = new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
  const url = URL.createObjectURL(source);
  try {
    const anchor = document.createElement("a");
    anchor.download = "qr-paper." + format.toLowerCase();
    if (format === "PNG") {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      const modules = svg.viewBox.baseVal.width;
      canvas.width = canvas.height = Math.ceil(1024 / modules) * modules;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      anchor.href = canvas.toDataURL("image/png");
    } else {
      anchor.href = url;
    }
    anchor.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
