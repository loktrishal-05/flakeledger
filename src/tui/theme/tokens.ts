export const TOKENS = [
  "canvas",
  "surface",
  "surfaceRaised",
  "textPrimary",
  "textSecondary",
  "textMuted",
  "rule",
  "accent",
  "focus",
  "running",
  "pass",
  "failure",
  "unstable",
  "runnerError",
  "blocked",
  "receipt",
  "proposed",
  "diffAdded",
  "diffRemoved",
  "synKeyword",
  "synString",
  "synNumber",
  "synComment",
  "synFunction",
  "synType",
] as const;

export type Token = typeof TOKENS[number];
export type Theme = {
  id: string;
  name: string;
  variant: "dark" | "light";
  colors: Record<Token, string>;
};
