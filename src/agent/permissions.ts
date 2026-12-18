import { isSensitivePath, protectedMessage } from './sensitive.ts';
import { posix } from 'node:path';
import type { ToolKind as Kind } from './tools/types.ts';

export type Action = 'allow' | 'ask' | 'deny';
export type Rule = { tool: string; pattern?: string; action: Action; source?: string };
export type Mode = 'plan' | 'build' | 'auto';
const modeOrder: Record<Mode, number> = { plan: 0, build: 1, auto: 2 };
export function restrictMode(mode: Mode, ceiling: Mode): Mode {
  return modeOrder[mode] <= modeOrder[ceiling] ? mode : ceiling;
}
export type Decision = { action: Action; rule?: Rule; reason: string };

const dangerousRules: readonly Rule[] = [
  ...[
    'rm -rf /*', 'rm -rf ~*', 'git push --force*', 'git push -f*', '* | sh',
    'curl * | *sh', 'mkfs*', 'dd if=*', 'shutdown*', 'format *', 'del /s *',
    'Remove-Item * -Recurse*', 'git reset --hard*',
  ].map((pattern): Rule => ({ tool: 'bash', pattern, action: 'deny' })),
];

export function BUILTIN_RULES(mode: Mode, readOnlyHint = false): Rule[] {
  return [
    ...dangerousRules.map(rule => ({ ...rule })),
    { tool: 'kind:edit', pattern: '**/package-lock.json', action: 'ask' },
    { tool: 'kind:read', action: 'allow' },
    { tool: 'kind:edit', action: mode === 'plan' ? 'deny' : mode === 'build' ? 'ask' : 'allow' },
    { tool: 'kind:execute', action: mode === 'auto' ? 'allow' : 'ask' },
    { tool: 'kind:fetch', action: mode === 'plan' ? 'deny' : mode === 'auto' ? 'allow' : 'ask' },
    { tool: 'kind:other', action: 'allow' },
    { tool: 'kind:mcp', action: mode === 'auto' || mode === 'plan' && readOnlyHint ? 'allow' : mode === 'build' ? 'ask' : 'deny' },
  ];
}

function compileGlob(pattern: string, bash: boolean) {
  const literals = new Map<string, bigint>();
  let position = 1n;
  let question = 0n;
  let star = 0n;
  let globstar = 0n;
  let directory = 0n;
  let directoryBody = 0n;
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!;
    if (char === '*') {
      const start = index;
      while (pattern[index + 1] === '*') index++;
      if (bash) globstar |= position;
      else if (index === start) star |= position;
      else if (pattern[index + 1] === '/') {
        index++;
        if ((directoryBody & (position >> 1n)) !== 0n) continue;
        directory |= position;
        position <<= 1n;
        directoryBody |= position;
      } else globstar |= position;
    } else if (char === '?') {
      question |= position;
    } else {
      literals.set(char, (literals.get(char) ?? 0n) | position);
    }
    position <<= 1n;
  }
  return { literals, end: position, question, star, globstar, directory, directoryBody };
}

// Walk the text once without backtracking. Bitset operations scale with pattern length.
function matchGlob(pattern: string, text: string, bash: boolean): boolean {
  const { literals, end, question, star, globstar, directory, directoryBody } = compileGlob(pattern, bash);
  function close(states: bigint): bigint {
    // Adjacent stars collapse, so the longest empty transition chain is **/ followed by a star.
    const afterDirectory = states | ((states & directory) << 2n);
    return afterDirectory | ((afterDirectory & (star | globstar)) << 1n);
  }

  let states = close(1n);
  for (let index = 0; index < text.length && states !== 0n; index++) {
    const char = text[index]!;
    const slash = char === '/' && !bash;
    const advance = (literals.get(char) ?? 0n) | (slash ? directoryBody : question);
    states = close(
      ((states & (advance | directory)) << 1n) |
      (states & (globstar | directoryBody | (slash ? 0n : star))) |
      (slash ? (states & directory) << 2n : 0n),
    );
  }
  return (states & end) !== 0n;
}

export function wildcardMatch(pattern: string, text: string): boolean {
  return matchGlob(pattern, text, false);
}

function commandText(value: string): string {
  return value.trim().replace(/[ \t]+/g, ' ');
}

function pathText(value: string): string {
  return value.replaceAll('\\', '/');
}

function matches(rule: Rule, tool: string, target: string, kind?: Kind): boolean {
  if (rule.tool !== '*' && rule.tool !== tool && rule.tool !== `kind:${kind}`) return false;
  if (rule.pattern === undefined) return true;
  if (tool === 'bash') return matchGlob(commandText(rule.pattern), commandText(target), true);
  if (kind === 'execute' || kind === 'other' || kind === 'mcp' || tool === 'webfetch') {
    return wildcardMatch(rule.pattern, target);
  }
  return wildcardMatch(pathText(rule.pattern).replace(/^\.\//, ''), posix.normalize(pathText(target)));
}

const strictness: Record<Action, number> = { allow: 0, ask: 1, deny: 2 };

function strictest(rules: readonly Rule[], tool: string, target: string, kind?: Kind): Rule | undefined {
  let winner: Rule | undefined;
  for (const rule of rules) {
    if ((!winner || strictness[rule.action] > strictness[winner.action]) && matches(rule, tool, target, kind)) {
      winner = rule;
    }
  }
  return winner;
}

function ruleReason(label: string, rule: Rule): string {
  return `${label} sets ${rule.action} for ${rule.tool}${rule.pattern === undefined ? '' : ` matching ${rule.pattern}`}`;
}

export function evaluate({
  tool, kind, target, mode, root, readOnlyHint = false, configRules = [], sessionGrants = [],
}: {
  tool: string; kind: Kind; target: string; mode: Mode;
  root?: string; readOnlyHint?: boolean; configRules?: readonly Rule[]; sessionGrants?: readonly Rule[];
}): Decision {
  // Rootless callers retain the legacy exact edit rule. Workspace access always supplies a root.
  const legacy = !root && kind === 'edit' && configRules.some(rule =>
    !rule.source && rule.pattern === '**/' + target && rule.action === 'allow' && matches(rule, tool, target, kind));
  if (!legacy && (kind === 'read' || kind === 'edit') && isSensitivePath(target, root ?? process.cwd())) {
    return { action: 'deny', reason: protectedMessage };
  }
  if (root && (kind === 'read' || kind === 'edit')) {
    const rule = strictest(configRules, tool, target, kind);
    if (rule?.action === 'deny') return { action: 'deny', rule, reason: ruleReason('config rule', rule) };
  }
  if (kind === 'mcp' && mode === 'plan' && !readOnlyHint) return { action: 'deny', reason: 'plan mode is read-only' };
  for (const rule of dangerousRules) {
    if (matches(rule, tool, target, kind) && !configRules.some(config =>
      config.action === 'allow' && config.pattern === rule.pattern && matches(config, tool, target, kind),
    )) {
      return { action: 'deny', rule: { ...rule }, reason: `protected target matches ${rule.pattern}` };
    }
  }

  if (kind === 'fetch' && mode === 'plan') {
    const rule = strictest(configRules, tool, target, kind);
    if (rule?.action !== 'allow' || !configRules.some(r => r.pattern && r.action === 'allow'
      && matches(r, tool, target, kind))) {
      return { action: 'deny', reason: 'plan mode requires an allowed host' };
    }
    return { action: 'allow', rule, reason: 'host allowed by config' };
  }

  const defaults = BUILTIN_RULES(mode, readOnlyHint).slice(dangerousRules.length);
  // Older sessions classified webfetch as "other".
  if (mode === 'plan' && kind === 'other' && tool === 'webfetch') defaults.push({ tool, action: 'ask' });
  const layers = [
    { rules: configRules.filter(rule => rule.action !== 'allow'), label: 'config rule' },
    { rules: sessionGrants, label: 'session grant' },
    { rules: configRules, label: 'config rule' },
    { rules: defaults, label: `${mode} mode` },
  ];
  for (const { rules, label } of layers) {
    const rule = strictest(rules, tool, target, kind);
    if (!rule) continue;
    const reason = mode === 'plan' && label === 'plan mode' && rule.action === 'deny'
      ? 'plan mode is read-only'
      : ruleReason(label, rule);
    return { action: rule.action, rule, reason };
  }
  return { action: 'deny', reason: 'no matching permission rule' };
}

type Scope = 'once' | 'session' | 'always';

export class GrantStore {
  private readonly grants: Record<Scope, Rule[]> = { once: [], session: [], always: [] };

  grant(rule: Rule, scope: Scope): void {
    this.grants[scope].push({ ...rule });
  }

  consumeOnce(tool: string, target: string, kind?: Kind): Rule | undefined {
    const once = this.grants.once;
    const rule = strictest(once, tool, target, kind);
    if (rule) once.splice(once.indexOf(rule), 1);
    return rule;
  }

  toSessionGrants(): Rule[] {
    return this.grants.session.map(rule => ({ ...rule }));
  }

  toConfigRules(): Rule[] {
    return this.grants.always.map(rule => ({ ...rule }));
  }
}

export function suggestPattern(tool: string, target: string): string {
  if (tool === 'webfetch') return target;
  if (tool === 'bash') return `${commandText(target).split(' ', 1)[0]} *`;
  return `${posix.dirname(pathText(target)).replace(/\/$/, '')}/**`;
}

export function failClosed(decision: Decision, interactive: boolean): Decision {
  return !interactive && decision.action === 'ask'
    ? { ...decision, action: 'deny', reason: 'approval required (headless)' }
    : decision;
}
