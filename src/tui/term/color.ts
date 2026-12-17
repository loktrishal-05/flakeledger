import type { Depth } from "./caps.ts";

export type RGB = readonly [number, number, number];

export function parseHex(hex: string): RGB {
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new TypeError("Expected #RRGGBB");
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >>> 16, (value >>> 8) & 255, value & 255];
}

const standard = [
  "000000", "cd0000", "00cd00", "cdcd00", "0000ee", "cd00cd", "00cdcd", "e5e5e5",
  "7f7f7f", "ff0000", "00ff00", "ffff00", "5c5cff", "ff00ff", "00ffff", "ffffff",
].map(hex => parseHex("#" + hex));

const extended: RGB[] = [];
const levels = [0, 95, 135, 175, 215, 255];
for (const r of levels) {
  for (const g of levels) {
    for (const b of levels) extended.push([r, g, b]);
  }
}
for (let n = 8; n <= 238; n += 10) extended.push([n, n, n]);

function nearest([r, g, b]: RGB, palette: RGB[]) {
  let distance = Infinity, index = 0;
  palette.forEach(([x, y, z], i) => {
    const d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
    if (d < distance) {
      index = i;
      distance = d;
    }
  });
  return index;
}

export const rgbTo256 = (rgb: RGB) => nearest(rgb, extended) + 16;
export const rgbTo16 = (rgb: RGB) => nearest(rgb, standard);

function escapeColor(rgb: RGB, depth: Depth, base: number) {
  if (depth === "none") return "";
  if (depth === "truecolor") return '\x1b[' + (base + 8) + ';2;' + rgb.join(";") + 'm';
  if (depth === "256") return '\x1b[' + (base + 8) + ';5;' + rgbTo256(rgb) + 'm';
  const i = rgbTo16(rgb);
  return '\x1b[' + (base + i % 8 + (i >= 8 ? 60 : 0)) + 'm';
}

export const fg = (rgb: RGB, depth: Depth) => escapeColor(rgb, depth, 30);
export const bg = (rgb: RGB, depth: Depth) => escapeColor(rgb, depth, 40);
