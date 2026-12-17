export type Depth = "none" | "16" | "256" | "truecolor";
type Options = {
  env: Record<string, string | undefined>;
  isTTY?: boolean;
  platform: string;
  columns?: number;
  rows?: number;
};

function colorDepth({ env, isTTY }: Options, modern: boolean): Depth {
  if (env.NO_COLOR) return "none";
  switch (env.FORCE_COLOR) {
    case "0": return "none";
    case "1": return "16";
    case "2": return "256";
    case "3": return "truecolor";
  }
  if (env.TERM === "dumb") return "none";
  if (modern || env.COLORTERM === "truecolor" || env.COLORTERM === "24bit") return "truecolor";
  if (env.TERM?.includes("256color")) return "256";
  return isTTY ? "16" : "none";
}

export function detectCapabilities(options: Options) {
  const { env, platform, columns, rows, isTTY } = options;
  const syncOutput = Boolean(env.WT_SESSION || env.TERM?.includes("kitty") ||
    ["WezTerm", "ghostty", "iTerm.app", "vscode"].includes(env.TERM_PROGRAM ?? ""));
  const legacy = platform === "win32" && !env.WT_SESSION && !env.TERM_PROGRAM && env.ConEmuANSI !== "ON";
  return {
    color: colorDepth(options, syncOutput),
    unicode: env.TERM !== "dumb" && !(legacy && env.FLAKELEDGER_ASCII === "1"),
    tty: Boolean(isTTY), syncOutput, width: columns ?? 80, height: rows ?? 24,
  };
}

export type Capabilities = ReturnType<typeof detectCapabilities>;
