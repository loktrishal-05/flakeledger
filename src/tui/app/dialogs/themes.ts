import type { Theme } from "../../theme/tokens.ts";
import { resolveTheme } from "../../theme/load.ts";
import { SelectDialog } from "./select.ts";

export function themeDialog(themes: readonly Theme[] | ReadonlyMap<string, Theme>, currentId: string,
  onPreview: (theme: Theme) => void, unicode = true) {
  const items = [...themes.values()].map(value => ({ value, label: value.name, detail: value.variant }));
  const index = new Map(items.map(({ value }) => [value.id, value]));
  return new SelectDialog({ title: "Theme", placeholder: "Filter themes", items, unicode,
    current: resolveTheme(currentId, index).theme, onPreview });
}
