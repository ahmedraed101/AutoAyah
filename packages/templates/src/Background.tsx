import type { BackgroundSegment, StyleConfig } from "@autoayah/core";

/** WCAG relative luminance of a #rgb or #rrggbb colour; null when it is not hex. */
function relativeLuminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Whether text over a background should be dark or light ink: media is always dark, colours by their luminance. */
export function backgroundTone(segment: BackgroundSegment | undefined, style: StyleConfig): "dark" | "light" {
  const fallback = style.theme === "dark" ? "dark" : "light";
  if (segment?.type === "image" || segment?.type === "video") return "dark";
  const base = style.theme === "dark" ? "#0b0f0c" : style.backgroundColor;
  const colors = segment?.type === "gradient" ? (segment.gradient ?? [base, style.primaryColor]) : segment?.type === "color" && segment.color ? [segment.color] : [];
  const lums = colors.map(relativeLuminance);
  if (!lums.length || lums.some((l) => l === null)) return fallback;
  const mean = (lums as number[]).reduce((a, b) => a + b, 0) / lums.length;
  return mean < 0.45 ? "dark" : "light";
}

type Props = {
  segment?: BackgroundSegment;
  style: StyleConfig;
  width: number;
  height: number;
  /** When true, show video element (Remotion will wrap with OffthreadVideo). */
  videoElement?: React.ReactNode;
  imageElement?: React.ReactNode;
};

export function BackgroundLayer({ segment, style, width, height, videoElement, imageElement }: Props) {
  const base = style.theme === "dark" ? "#0b0f0c" : style.backgroundColor;
  if (!segment || segment.type === "color") {
    return (
      <div
        style={{
          position: "absolute",
          inset: 0,
          width,
          height,
          background: segment?.color ?? base,
        }}
      />
    );
  }
  if (segment.type === "gradient") {
    const [a, b] = segment.gradient ?? [base, style.primaryColor];
    return (
      <div
        style={{
          position: "absolute",
          inset: 0,
          width,
          height,
          background: `linear-gradient(160deg, ${a}, ${b})`,
        }}
      />
    );
  }
  if (segment.type === "image" && imageElement) {
    return <div style={{ position: "absolute", inset: 0, width, height }}>{imageElement}</div>;
  }
  if (segment.type === "video" && videoElement) {
    return <div style={{ position: "absolute", inset: 0, width, height }}>{videoElement}</div>;
  }
  return (
    <div style={{ position: "absolute", inset: 0, width, height, background: base }} />
  );
}
