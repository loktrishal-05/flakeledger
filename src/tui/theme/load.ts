import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { configDir } from "../../config/paths.ts";
import { parseHex } from "../term/color.ts";
import { daybook, nightShift } from "./builtin.ts";
import { TOKENS, type Theme } from "./tokens.ts";

type Fields = Record<string, unknown>;

function object(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function label(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/\p{Cc}/u.test(value);
}

function build(data: Fields, base?: Theme): Theme {
  const { id, name = id, variant = base?.variant, colors } = data;
  if (!label(id) || !label(name)) throw new Error("Invalid theme id or name");
  if (variant !== "dark" && variant !== "light") throw new Error("Invalid variant");
  if (!object(colors)) throw new Error("Expected colors object");
  const result = { ...base?.colors };
  for (const token of TOKENS) {
    const color = Object.hasOwn(colors, token) ? colors[token] : result[token];
    if (typeof color !== "string") throw new Error("Missing or invalid " + token);
    parseHex(color);
    result[token] = color;
  }
  return { id, name, variant, colors: result as Theme["colors"] };
}

function files(dir: string, warnings: string[]) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith(".json"))
      .map(entry => entry.name).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") warnings.push("Cannot read theme directory");
    return [];
  }
}

function layer(dir: string, themes: Map<string, Theme>, warnings: string[]) {
  const pending = new Map<string, Fields>();
  for (const file of files(dir, warnings)) {
    try {
      const data: unknown = JSON.parse(readFileSync(join(dir, file), "utf8"));
      if (!object(data)) throw new Error("Expected object");
      pending.set(file, data);
    } catch {
      warnings.push(file + ": unreadable or invalid theme JSON");
    }
  }

  // Resolve forward references without recursing through untrusted files.
  let previous = Infinity;
  while (pending.size < previous && pending.size) {
    previous = pending.size;
    for (const [file, data] of pending) {
      const parent = data.extends;
      const base = label(parent) ? themes.get(parent) : undefined;
      if (parent !== undefined && !base) continue;
      pending.delete(file);
      try {
        const theme = build(data, base);
        themes.set(theme.id, theme);
      } catch (error) {
        warnings.push(file + ": " + (error as Error).message);
      }
    }
  }
  for (const file of pending.keys()) warnings.push(file + ": unknown or cyclic base theme");
}

// Explicit dirs are theme directories ordered from lowest to highest priority.
export function loadThemes({ dirs = [join(configDir(), "themes"), resolve(".flakeledger", "themes")] }:
  { dirs?: readonly string[] } = {}) {
  const themes = new Map([nightShift, daybook].map(theme => [theme.id, theme]));
  const warnings: string[] = [];
  for (const dir of [join(import.meta.dirname, "themes"), ...dirs]) layer(dir, themes, warnings);
  return { themes, warnings };
}

export function resolveTheme(id: string, themes: ReadonlyMap<string, Theme>) {
  const theme = themes.get(id);
  if (theme) return { theme };
  return {
    theme: themes.get(nightShift.id) ?? nightShift,
    warning: "Unknown theme " + id + ", using night-shift",
  };
}
