import { readFileSync } from "node:fs";
import type { Theme } from "./tokens.ts";

// The built-in palettes are data, kept as JSON next to this module in the same format as user themes.
function builtIn(id: string): Theme {
  return JSON.parse(readFileSync(new URL(`./builtin/${id}.json`, import.meta.url), "utf8")) as Theme;
}

export const nightShift: Theme = builtIn("night-shift");
export const daybook: Theme = builtIn("daybook");
