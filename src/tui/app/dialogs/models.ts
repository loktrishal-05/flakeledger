import { SelectDialog } from "./select.ts";

type ModelRow = { ref: string; provider: string; keyStatus: string; current: boolean };

function detail(status: string) {
  if (["set", "key set"].includes(status)) return "key set";
  if (["not-needed", "not needed", "none"].includes(status)) return "not needed";
  return "no key";
}

export function modelDialog(rows: readonly ModelRow[], unicode = true) {
  return new SelectDialog({ title: "Model", placeholder: "Filter models", unicode,
    current: rows.find(row => row.current)?.ref,
    items: rows.map(row => ({ label: row.ref, value: row.ref, group: row.provider,
      detail: detail(row.keyStatus) })) });
}
