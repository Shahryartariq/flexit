import { describe, expect, it } from "vitest";
import { SKILLS, skillColors } from "./skills";

type Rgb = [number, number, number];

/** OKLCH to sRGB (0–1), clipped the way a browser on an ordinary screen shows it. */
function toRgb(lightness: number, chroma: number, hue: number): Rgb {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear: Rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}

/** Relative luminance; `toRgb` gives linear light already. */
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function contrast(one: Rgb, other: Rgb) {
  const [light, dark] = [luminance(one), luminance(other)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** The light and dark versions of `light-dark(oklch(…), oklch(…))`. */
function parse(color: string): Rgb[] {
  return [...color.matchAll(/oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g)].map((m) => toRgb(+m[1], +m[2], +m[3]));
}

describe("skill colours", () => {
  it.each(SKILLS.map((s) => s.slug))("%s stays readable in light and dark", (slug) => {
    const colors = skillColors(slug);
    const [background, strong, ink] = [colors.background, colors.strong, colors.ink].map(parse);
    for (const theme of [0, 1]) {
      expect(contrast([1, 1, 1], strong[theme]), `white on strong, theme ${theme}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink[theme], background[theme]), `ink on background, theme ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
