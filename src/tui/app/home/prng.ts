import { mulberry32 } from "../../../../fixture/rng.ts";

export { mulberry32 };

export function int(random: () => number, min: number, max: number) {
  return min + Math.trunc(random() * (max - min + 1));
}

export function pick<T>(random: () => number, items: readonly T[]): T {
  return items[int(random, 0, items.length - 1)]!;
}

export function chance(random: () => number, probability: number) {
  return random() < probability;
}

export function sceneRandom(width: number, height: number, seed: number) {
  return mulberry32(seed ^ Math.imul(width, 0x9e3779b1) ^ Math.imul(height, 0x85ebca6b));
}
