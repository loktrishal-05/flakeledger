import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import { loadConfig } from './config/load.ts';
import { validateConfig } from './config/schema.ts';
import { repositoryRoot } from './target.ts';
import { safePath } from './safe-path.ts';
import { parseArgs } from 'node:util';
import { diagnostic, redactedJson } from './ledger.ts';
import { chaosPoints } from './chaos.ts';
import { buildReport } from './report.ts';
import { RunLockedError } from './run-lock.ts';
import pkg from '../package.json' with { type: 'json' };

const help = `Usage: flakeledger [--help | --version]
  flakeledger [--model provider/model] [--agent name] [--mode plan|build|auto] [--theme name] [--motion auto|full|reduced|off] [--continue|-c | --session id] [--plain]
  Use --plain for line-based chat or flakeledger exec for one prompt.
  run --run-dir runs/<id> --minutes N [--max-seed N] [--slice-seeds N] [--no-fix] [--publish | --no-publish] [--repo <dir>] [--chaos-kill-at <point>] [--chaos-kill-after N]
  resume --run-dir runs/<id> [--minutes N] [--max-seed N] [--slice-seeds N] [--no-fix] [--publish | --no-publish] [--repo <dir>] [--chaos-kill-at <point>] [--chaos-kill-after N]
  supervise --run-dir runs/<id> --minutes N [--detach] [--max-crashes N] [--min-free-mb N] [run options]
  repro --run-dir runs/<id> [--test <id>] [--seed N] [--runs N] [--repo <dir>] [--out bundle.json] [--bundle-only]
  radar [runs-dir ...] [--json]
  passport --run-dir runs/<id> [--patch file] [--out file | --check file]
  dashboard [runs-dir] --out file.html
  doctor
  watch <run-dir>
  verify-run --run-dir runs/<id> [--repo <dir>] [--official] [--max-gap-min N] [--online]
  report --run-dir runs/<id> [--repo <dir>]
--repo selects a Git root with flakeledger.json (default: bundled fixture).
  doctor --scan
  redteam [--out runs/redteam.json]
  stats [--days N] [--project] [--json]
  exec [prompt|-] [--model provider/model] [--agent build|plan|explore] [--mode plan|build|auto] [--yes] [--review] [--trust-project]
    [--file|-f path] [--json] [--output-last-message file] [--max-turns N] [--timeout seconds]
    [--continue|-c | --session id | --no-session]
  sessions list [--json]
  sessions show|verify <id> [--json]
  sessions export <id> [--out file]
  sessions import <file>
  sessions delete <id>
  config [--json] [--model provider/model] [--theme name] [--motion auto|full|reduced|off] [--mode plan|build|auto] [--agent name]
  commands [--json]
  agents [--json]
  trust list|add|remove|status
  models [--remote] [--json]
  mcp list [--json] | mcp serve [--repo dir]
  learn list [--json] [--all]
  learn show <id> [--json]
  learn disable <id>
  learn clear
Resume defaults to the original duration and seed limit. Each invocation has its own time budget.
Run/resume options: --max-tirion-calls N (default 12 per run; resume can only lower it),
--fix-timeout-sec N (default 600, minimum 60 per attempt, capped by remaining shift time),
--heartbeat-sec N (default 300). Create STOP in the run directory, current directory or repo .flakeledger/ to drain.
--slice-seeds sets the maximum new seeds per Hunter batch (default 20).
supervise restarts a crashed or hung shift with backoff, stops on a crash loop, waits for free memory and keeps its
first deadline if you start it again. --detach keeps it running after this terminal closes.
--detect-rate R sizes the replay to catch a remaining failure rate R (for example 0.05); --confidence C (default 0.95).
--max-fresh-runs N caps fresh replay runs (default 300). A capped replay ends in NEEDS_REVIEW, never as fixed.
--sandbox docker runs every test in a container (node:24-slim, or pass an image): no network, read-only source,
non-root, 1 GB, 2 CPUs. The shift refuses to start without it. pytest needs an image with pytest.
Tirion runs on the host; its shell commands run only under its own OS sandbox (no network, no writes outside the worktree,
no reading the rest of your home folder; set FLAKELEDGER_TIRION_READS=open to allow that).
--publish explicitly enables draft PRs for this invocation only (default --no-publish).
--allow-dirty permits a dirty target checkout and records it in the report.
--no-fix runs a Hunter-only shift without launching Tirion.
--memory-dir <dir> opts into local replay-verified patterns for this invocation.
Recovery testing only: --chaos-kill-at selects ${chaosPoints.join(' or ')} (default ${chaosPoints[0]}).
--chaos-kill-after N selects the Nth occurrence of the selected point (default 1). Omit both to run normally.

Planned commands (not yet implemented):
  chaos`;

async function printModels(cwd: string, args: string[]) {
  const { values: { remote, json } } = parseArgs({ args, options: {
    remote: { type: 'boolean' }, json: { type: 'boolean' },
  } });
  const { loadConfig } = await import('./config/load.ts');
  const { DEFAULT_MODEL_GUIDANCE, listModels, pickDefaultModel } = await import('./agent/providers.ts');
  const { config, errors } = loadConfig({ cwd });
  const models = await listModels(config, process.env, { remote: remote && errors.length === 0 });
  const defaultModel = pickDefaultModel(config, process.env);
  const guidance = defaultModel === null ? DEFAULT_MODEL_GUIDANCE : undefined;
  if (json) {
    console.log(redactedJson({ models, defaultModel, guidance, errors }));
  } else {
    const width = models.reduce((max, model) => Math.max(max, diagnostic(model.ref).length), 'MODEL'.length);
    console.log(`${'MODEL'.padEnd(width)}  ${'KEY'.padEnd(10)}  CONTEXT`);
    for (const model of models) {
      const key = model.needsKey ? (model.hasKey ? 'set' : 'missing') : 'not needed';
      console.log(`${diagnostic(model.ref).padEnd(width)}  ${key.padEnd(10)}  ${model.contextWindow ?? '-'}${model.error ? `  ${model.error}` : ''}`);
    }
    for (const error of errors) console.error(diagnostic(`${error.path}: ${error.message}`));
    console.log(diagnostic(`Default model: ${defaultModel ?? `none. ${guidance}`}`));
  }
  return errors.length ? 1 : 0;
}

async function printExtensions(cwd: string, args: string[], kind: 'commands' | 'agents') {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const { loadCommands } = await import('./agent/commands.ts');
  const { loadConfig } = await import('./config/load.ts');
  const { configDir } = await import('./config/paths.ts');
  const { config, errors, trusted } = loadConfig({ cwd });
  const options = { cwd, configDir: configDir(), config, trusted };
  if (kind === 'agents') {
    const { loadAgents } = await import('./ext/agents.ts');
    const agents = await loadAgents(options);
    const rows = agents.map(({ id, description, scope, mode, model, tools }) =>
      ({ name: id, description, mode: scope, permission: mode, model, tools }));
    if (values.json) console.log(redactedJson(rows));
    else for (const row of rows) console.log(diagnostic([row.name, row.mode, row.permission, row.description].join('  ')));
  } else {
    const rows = (await loadCommands(options))
      .map(({ name, source, description, warning }) => ({ name, source, description, warning }));
    if (values.json) console.log(redactedJson(rows));
    else for (const row of rows) console.log(diagnostic([`/${row.name}`, row.source, row.description, row.warning].filter(Boolean).join('  ')));
  }
  for (const error of errors) console.error(diagnostic(error.message));
  return errors.length ? 1 : 0;
}

async function execute(command: string, args: string[]) {
  try {
    const cwd = realpathSync(process.cwd());
    if (command === 'watch') {
      if (args.length !== 1 || /[\x00-\x1f]/.test(args[0]!)) throw new RangeError('Expected watch <run-dir>');
      const input = args[0]!;
      const root = process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR === '1' && isAbsolute(input) ? realpathSync(tmpdir()) : cwd;
      const runDir = safePath(root, input);
      const { watchRun } = await import('./tui/app/watch.ts');
      return await watchRun(runDir);
    }
    if (command === 'completion') {
      const { completionScript } = await import('./completion.ts');
      const shell = args[0];
      if (shell !== 'bash' && shell !== 'zsh' && shell !== 'fish' && shell !== 'powershell') {
        console.error('Usage: flakeledger completion bash|zsh|fish|powershell');
        return 2;
      }
      process.stdout.write(completionScript(shell));
      return 0;
    }
    if (command === 'commands' || command === 'agents') return await printExtensions(cwd, args, command);
    if (command === 'exec') {
      const { runExec } = await import('./exec.ts');
      return await runExec(args, { cwd });
    }
    if (command === 'trust') {
      const { trustCommand } = await import('./config/trust.ts');
      return await trustCommand(cwd, args);
    }
    if (command === 'models') return await printModels(cwd, args);
    if (command === 'stats') {
      const { statsCommand } = await import('./session/stats.ts');
      return await statsCommand(args, cwd);
    }
    if (command === 'mcp') {
      const { mcpCommand } = await import('./ext/mcp.ts');
      return await mcpCommand(cwd, args);
    }
    if (command === 'learn') {
      const { learningCommand } = await import('./learning/cli.ts');
      return await learningCommand(args);
    }
    if (command === 'sessions') {
      const { sessionsCommand } = await import('./session/cli.ts');
      return await sessionsCommand(args, cwd);
    }
    if (command === 'config') {
      const { values: { json, ...flags } } = parseArgs({ args, options: {
        json: { type: 'boolean' }, model: { type: 'string' }, theme: { type: 'string' },
        motion: { type: 'string' }, mode: { type: 'string' }, agent: { type: 'string' },
      } });
      const { printConfig } = await import('./config/print.ts');
      return printConfig(cwd, json === true, flags);
    }
    if (command === 'supervise') {
      const { superviseCommand } = await import('./supervisor.ts');
      return await superviseCommand(cwd, args);
    }
    if (command === 'repro') {
      const { reproCommand } = await import('./repro.ts');
      return await reproCommand(cwd, args);
    }
    if (command === 'radar') {
      const { radarCommand } = await import('./radar.ts');
      return radarCommand(cwd, args);
    }
    if (command === 'dashboard') {
      const { overviewCommand } = await import('./overview.ts');
      return overviewCommand(cwd, args);
    }
    if (command === 'passport') {
      const { passportCommand } = await import('./passport.ts');
      return passportCommand(cwd, args);
    }
    if (command === 'doctor') {
      if (args.length === 1 && args[0] === '--scan') {
        const { publicationIssues } = await import('./security/scan.ts');
        const issues = publicationIssues(cwd);
        if (issues.length) console.error(issues.join('\n'));
        else console.log('Publication scan passed');
        return issues.length ? 1 : 0;
      }
      if (args.length) throw new RangeError('doctor does not accept arguments');
      const { doctor } = await import('./doctor.ts');
      const result = await doctor();
      console.log(result.lines.join('\n'));
      return result.ok ? 0 : 1;
    }
    if (command === 'redteam') {
      const { values } = parseArgs({ args, options: { out: { type: 'string' } } });
      const { runRedteam } = await import('./redteam.ts');
      const report = runRedteam(safePath(cwd, values.out ?? 'runs/redteam.json'));
      console.log(report.summary);
      return report.ok ? 0 : 1;
    }
    const { values } = parseArgs({ args, options: {
      'run-dir': { type: 'string' }, repo: { type: 'string' },
      ...(command === 'verify-run' ? {
        official: { type: 'boolean' }, online: { type: 'boolean' }, 'max-gap-min': { type: 'string' },
      } as const : {}),
      minutes: { type: 'string' }, 'max-seed': { type: 'string' },
      publish: { type: 'boolean' }, 'no-publish': { type: 'boolean' },
      'max-tirion-calls': { type: 'string' }, 'heartbeat-sec': { type: 'string' }, 'fix-timeout-sec': { type: 'string' },
      'memory-dir': { type: 'string' },
      'allow-dirty': { type: 'boolean' }, 'no-fix': { type: 'boolean' }, 'slice-seeds': { type: 'string' },
      sandbox: { type: 'string' }, confidence: { type: 'string' }, 'detect-rate': { type: 'string' }, 'max-fresh-runs': { type: 'string' },
      'chaos-kill-at': { type: 'string' }, 'chaos-kill-after': { type: 'string' },
    } });
    const input = values['run-dir'];
    if (!input || /[\x00-\x1f]/.test(input)) throw new RangeError('Missing or invalid --run-dir');
    const tempRun = process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR === '1' && isAbsolute(input);
    const runDir = safePath(tempRun ? realpathSync(tmpdir()) : cwd, input);
    const repoDir = values.repo === undefined ? undefined : repositoryRoot(values.repo);
    if (values.publish && values['no-publish']) throw new RangeError('Conflicting publish options');
    if (command === 'report' || command === 'verify-run') {
      const allowed = command === 'report' ? ['run-dir'] : ['run-dir', 'official', 'online', 'max-gap-min'];
      if (Object.keys(values).some(key => key !== 'repo' && !allowed.includes(key))) throw new RangeError(`Invalid ${command} options`);
      if (repoDir) {
        // Reports use the frozen inventory, even after HEAD or the config moves.
        const { readManifest } = await import('./run-data.ts');
        const { git } = await import('./fixer.ts');
        const { commit, target } = readManifest(runDir);
        if (!target || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) ||
            (await git(repoDir, 'cat-file', '-t', commit)).trim() !== 'commit') {
          throw new RangeError('--repo does not contain the recorded target commit');
        }
      }
      if (command === 'verify-run') {
        const maxGapMin = Number(values['max-gap-min'] ?? 15);
        if (!Number.isFinite(maxGapMin) || maxGapMin <= 0) throw new RangeError('Invalid --max-gap-min');
        const { verifyRun, verifyHeads } = await import('./verify-run.ts');
        const result = verifyRun(runDir, { official: values.official === true, maxGapMin });
        if (values.online && result.heads) {
          const { publicationCommands } = await import('./publisher.ts');
          if (!await verifyHeads(result.heads, publicationCommands(repoDir ?? cwd, undefined, runDir).gh)) {
            console.log(result.summary.replace('PASS verified', 'FAIL GitHub PR head check; locally verified'));
            return 1;
          }
        }
        console.log(result.summary);
        return result.ok ? 0 : 1;
      }
      console.log(buildReport(runDir));
    } else {
      // Reporting must not require the current fixture inventory or runner.
      const { runShift } = await import('./shift.ts');
      const { defaultImage } = await import('./sandbox.ts');
      const minutes = values.minutes === undefined ? undefined : Number(values.minutes);
      const maxSeed = values['max-seed'] === undefined ? undefined : Number(values['max-seed']);
      const sliceSeeds = values['slice-seeds'] === undefined ? undefined : Number(values['slice-seeds']);
      const chaosKillAfter = values['chaos-kill-after'] === undefined ? undefined : Number(values['chaos-kill-after']);
      const cap = values['max-tirion-calls'];
      if (cap !== undefined && !/^\d+$/.test(cap)) throw new RangeError('Invalid --max-tirion-calls');
      const maxTirionCalls = cap === undefined ? undefined : Number(cap);
      const heartbeatSec = values['heartbeat-sec'] === undefined ? undefined : Number(values['heartbeat-sec']);
      const fixTimeoutSec = values['fix-timeout-sec'] === undefined ? undefined : Number(values['fix-timeout-sec']);
      const number = (value?: string) => value === undefined ? undefined : Number(value.trim() || Number.NaN);
      const replay = { confidence: number(values.confidence), detectRate: number(values['detect-rate']), maxFreshRuns: number(values['max-fresh-runs']) };
      const memoryDir = values['memory-dir'] === undefined ? undefined : safePath(cwd, values['memory-dir']);
      await runShift({ ...replay, sandbox: values.sandbox === 'docker' ? defaultImage : values.sandbox, runDir, repoDir, memoryDir, target: !!repoDir, allowDirty: values['allow-dirty'], maxTirionCalls, heartbeatSec, fixTimeoutSec, publish: values.publish, minutes, maxSeed, sliceSeeds, noFix: values['no-fix'], model: process.env.FLAKELEDGER_MODEL || 'echo',
        chaosKillAfter, chaosKillAt: values['chaos-kill-at'], resume: command === 'resume' });
    }
    return 0;
  } catch (error) {
    console.error(diagnostic(error));
    if (error instanceof RunLockedError) return 3;
    return error instanceof RangeError || error instanceof TypeError ? 2 : 1;
  }
}

function interactive(argv: readonly string[], lineInput: boolean) {
  try {
    const text = { type: 'string' } as const;
    const { values: flags } = parseArgs({ args: [...argv], options: {
      model: text, agent: text, mode: text, theme: text, motion: text, session: text,
      continue: { type: 'boolean', short: 'c' }, plain: { type: 'boolean' },
    } });
    const { session, continue: resume, agent, plain, ...settings } = flags;
    if (session !== undefined && (resume || !/^ses_[a-z0-9]{16}$/.test(session))) {
      throw new RangeError('Expected a valid --session id without --continue');
    }
    const { errors } = validateConfig({ ...settings, defaultAgent: agent ?? 'build' }, 'CLI');
    if (errors.length) throw new RangeError(errors[0]!.message);
    if (!lineInput && !process.stdin.isTTY && !process.stdout.isTTY && !plain && !flags.model && process.env.FLAKELEDGER_PLAIN !== '1' &&
        process.env.TERM !== 'dumb' && process.env.FLAKELEDGER_ASCII !== '1' && !loadConfig({ flags }).config.tui?.plain) {
      console.log(help);
      return 0;
    }
    return launch(flags);
  } catch (error) {
    console.error(diagnostic(error));
    return 2;
  }
}

async function launch(flags: import('./tui/app/index.ts').TuiFlags) {
  try {
    const cwd = realpathSync(process.cwd());
    const { loadConfig } = await import('./config/load.ts');
    let loaded = loadConfig({ cwd, flags });
    if (!loaded.trusted && process.stdin.isTTY && process.stdout.isTTY) {
      const { createInterface } = await import('node:readline/promises');
      const { recordTrust, trustPath } = await import('./config/trust.ts');
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      try {
        console.log('Workspace trust request');
        console.log(redactedJson(loaded.projects.map(({ config }) => ({
          mcp: config.mcp, providers: config.providers, permissions: config.permissions,
        })), 2).replace(/[\x00-\x1f]/g, ' '));
        const choice = await prompt.question('1 Trust once / 2 Trust and remember / 3 Inspect only: ');
        if (choice === '2') await recordTrust(loaded.identity, trustPath(loaded.identity), 'add');
        if (choice === '1' || choice === '2') loaded = loadConfig({ cwd, flags, approvedDigest: loaded.identity.digest });
      } finally { prompt.close(); }
    }
    const { config, errors, trusted, ceiling } = loaded;
    if (errors.length) throw new RangeError(errors.map(e => `${e.path}: ${e.message}`).join('; '));
    const { startTui } = await import('./tui/app/index.ts');
    return await startTui({ cwd, config, flags, trusted, ceiling });
  } catch (error) {
    console.error(diagnostic(error));
    return error instanceof RangeError ? 2 : 1;
  }
}

export function main(argv: readonly string[], lineInput = false): number | Promise<number> {
  const [command = ''] = argv;
  if (!argv.length || ['--model', '--agent', '--mode', '--theme', '--motion', '--continue', '-c', '--session', '--plain'].includes(command.split('=')[0]!)) {
    return interactive(argv, lineInput);
  }
  if (argv.length > 1 && (command === '--help' || command === '--version')) {
    console.error(diagnostic(`${command} does not accept extra arguments.`));
    return 2;
  }
  switch (command) {
    case 'trust':
    case 'run':
    case 'resume':
    case 'supervise':
    case 'repro':
    case 'radar':
    case 'passport':
    case 'dashboard':
    case 'config':
    case 'commands':
    case 'agents':
    case 'models':
    case 'mcp':
    case 'doctor':
    case 'watch':
    case 'verify-run':
    case 'report':
    case 'redteam':
    case 'stats':
    case 'exec':
    case 'completion':
    case 'sessions':
    case 'learn':
      return execute(command, argv.slice(1));
    case '--version':
      console.log(pkg.version);
      return 0;
    case '--help':
      console.log(help);
      return 0;
    default:
      console.error(diagnostic(`Unknown command: ${command}. See --help.`));
      return 2;
  }
}
