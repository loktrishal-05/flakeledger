import { readFileSync } from "node:fs";

const scripts = new Map([
  ["bash", "flakeledger.bash"],
  ["zsh", "_flakeledger"],
  ["fish", "flakeledger.fish"],
  ["powershell", "flakeledger.ps1"],
]);

export function completionScript(shell: "bash" | "zsh" | "fish" | "powershell"): string {
  const file = scripts.get(shell);
  if (!file) throw new Error("Unsupported completion shell");
  return readFileSync(new URL("../scripts/completions/" + file, import.meta.url), "utf8");
}
