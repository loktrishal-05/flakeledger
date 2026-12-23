import { randomUUID } from 'node:crypto';
import { safePath } from '../safe-path.ts';
import {
  AgentWorkflowRunner, EchoModelProvider, OmegaRuntime, ProviderRegistry, ToolRegistry, agentStep,
  createProviderFromModel, defineWorkflow, tool, toolStep, withModelProviderOperationDeadline,
  ModelProviderOperationDeadlineError, type AgentWorkflowCheckpoint, type ModelProvider,
} from '@future-agi/omega-core';
import { classify } from '../classify.ts';
import { diagnostic, type LedgerRecord } from '../ledger.ts';
import { buildReport, isReporterNote } from '../report.ts';
import { readAttempts, writeRunJson } from '../run-data.ts';
import { createCrew } from './crew.ts';
import { verifyBatch, type Publisher } from './verify-batch.ts';
import type { chaosHook } from '../chaos.ts';
import { fixBatch, recoverFixes, type FixControls } from './fix-batch.ts';

interface Slice {
  runDir: string;
  fixer: FixControls;
  publisher: Publisher;
  chaos?: ReturnType<typeof chaosHook>;
  model: string | ModelProvider;
  maxSeed?: number;
  firstSeed?: number;
  history?: LedgerRecord[];
  event(action: string, fields: object): void;
  attempts(firstSeed: number, maxSeed?: number): Promise<void>;
  afterCheckpoint(): void;
}

function counts(runDir: string) {
  const unique = new Map(readAttempts(runDir).map(row => [row.runKey, row]));
  const verdicts: Record<string, number> = {};
  for (const { verdict } of classify([...unique.values()])) {
    verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  }
  const prose = verdicts.intermittent ? 'Review the failing seeds for details.' : 'Review the ledger for details.';
  return { attempts: unique.size, verdicts, prose };
}

function loadCheckpoint(path: string, history: LedgerRecord[], valid: Set<string>) {
  // The ledger is synced first. Repair a crash between append and atomic rename.
  const last = history.findLast(e => e.action === 'workflow.checkpointed' ||
    e.action === 'shift_finished' || e.action === 'shift_stopped');
  // Only a closed shift gets a fresh budget for another batch. A crash after
  // Omega's final checkpoint but before closing the shift still needs recovery.
  if (last?.action !== 'workflow.checkpointed') return;
  const latest = structuredClone(last.checkpoint) as AgentWorkflowCheckpoint;
  const nodes = latest.state.nodes as { fixer?: { content: { candidates: string[] } } } | undefined;
  const batch = nodes?.fixer?.content;
  if (batch?.candidates) batch.candidates = batch.candidates.filter(hash => valid.has(hash));
  // Never parse the cache: recoverLedger already verified the authoritative copy.
  writeRunJson(path, latest);
  return { checkpoint: latest, firstSeed: Number(last.firstSeed ?? 1), maxSeed: last.maxSeed as number | undefined };
}

export async function runWorkflowSlice(slice: Slice) {
  const { runDir, model, event, history } = slice;
  const path = safePath(runDir, 'omega-checkpoint.json');
  const saved = history && loadCheckpoint(path, history,
    await recoverFixes(runDir, slice.fixer.repoDir, history, event));
  const checkpoint = saved?.checkpoint;
  const firstSeed = saved?.firstSeed ?? slice.firstSeed ?? 1;
  const maxSeed = saved?.maxSeed ?? slice.maxSeed;
  const input = checkpoint?.state.input ?? randomUUID();
  // Only this stable provider id enters the workflow fingerprint. Resolve the
  // actual model inside the agent call, before Omega can checkpoint its output.
  const providerId = 'reporter-model';
  const crew = createCrew(providerId);
  function failed(message: string) {
    event('reporter_failed', { role: 'reporter', slice: input, message: diagnostic(message) });
    return { content: 'Unavailable' };
  }
  const reporter: ModelProvider = {
    id: providerId, supports: ['text'],
    async generate(request) {
      if (slice.fixer.stopRequested?.()) return { content: 'Unavailable' };
      let content: unknown;
      let invalid = false;
      try {
        const provider = typeof model !== 'string' ? model :
          model === 'echo' ? new EchoModelProvider() : createProviderFromModel(model);
        const response = await withModelProviderOperationDeadline(provider, 15_000).generate({
          ...request, agent: { ...request.agent, model: provider.id },
        });
        invalid = Boolean(response.decline || response.truncation || response.toolCalls?.length || response.handoff);
        content = response.content;
      } catch (error) {
        // Provider exceptions can embed entire HTTP bodies. Never persist them.
        return failed(error instanceof ModelProviderOperationDeadlineError
          ? 'Reporter request timed out.' : 'Reporter provider failed.');
      }
      if (invalid || typeof content !== 'string' || !content.trim()) {
        return failed('Reporter returned invalid output.');
      }
      if (!isReporterNote(content)) {
        event('reporter_rejected', { role: 'reporter', slice: input });
        return { content: 'Unavailable' };
      }
      return { content };
    },
  };
  type Role = keyof typeof crew;
  function handoff(from: Role, to: Role) {
    if (slice.fixer.stopRequested?.()) return;
    if (!crew[from].spec.handoffs?.includes(to)) throw new Error('Undeclared handoff');
    if (!history?.some(e => e.action === 'handoff' && e.slice === input && e.from === from && e.to === to)) {
      event('handoff', { role: from, from, to, slice: input });
    }
  }

  const workflow = defineWorkflow({ name: 'hunter-shift', steps: [
    toolStep('attempts', tool({ name: 'run_attempts', description: 'Run unfinished seeded files.', inputSchema: {},
      async execute() {
        await slice.attempts(firstSeed, maxSeed);
        return 'complete';
      } })),
    toolStep('classify', tool({ name: 'classify', description: 'Count ledger verdicts.', inputSchema: {},
      execute() {
        const result = counts(runDir);
        if (!slice.fixer.noFix) handoff('hunter', 'fixer');
        return result;
      } })),
    toolStep('fixer', tool({ name: 'fixer', description: 'Propose bounded fixes for intermittent tests.', inputSchema: {},
      async execute() {
        if (slice.fixer.noFix || slice.fixer.stopRequested?.()) return { candidates: [] };
        const logged = (action: string, fields: object) => event(action, { slice: input, ...fields });
        // Patches saved by an earlier shift get their replay before new Tirion calls can spend the budget.
        await verifyBatch({ ...slice, event: logged }, true);
        const batch = await fixBatch(runDir, logged, slice.fixer);
        handoff('fixer', 'verifier');
        return batch;
      } })),
    toolStep('verifier', tool({ name: 'verifier', description: 'Guard, replay and issue receipts for candidates.', inputSchema: {},
      async execute() {
        if (slice.fixer.noFix || slice.fixer.stopRequested?.()) return { verdicts: [] };
        const result = await verifyBatch({ ...slice, event: (action, fields) => event(action, { slice: input, ...fields }) });
        handoff('verifier', 'reporter');
        return result;
      } })),
    agentStep('reporter', crew.reporter, { inputFrom: 'nodes.classify.content.prose' }),
    toolStep('report', tool({ name: 'write_report', description: 'Write the ledger-based report.', inputSchema: { summary: 'string' },
      execute({ summary }) {
        if (isReporterNote(summary) && !history?.some(e => e.action === 'report_summary' && e.slice === input)) {
          event('report_summary', { role: 'reporter', slice: input, summary });
        }
        buildReport(runDir);
        return 'morning-report.md';
      } }), { arguments: { summary: '{{nodes.reporter.content}}' } }),
  ] });
  const tools = new ToolRegistry();
  for (const definition of workflow.tools) tools.register(definition);
  const providers = new ProviderRegistry().register(reporter);
  const runner = new AgentWorkflowRunner({
    journal: false, // In-flight tools reconcile against FlakeLedger's own durable keys.
    runtime: new OmegaRuntime({ tools, providers }), agents: Object.values(crew).map(a => a.spec),
    onEvent({ kind, checkpoint }) {
      if (kind !== 'workflow.checkpointed' || !checkpoint) return;
      event(kind, { role: 'omega', checkpointId: checkpoint.id, checkpoint, firstSeed, maxSeed });
      writeRunJson(path, checkpoint);
      slice.afterCheckpoint();
    },
  });
  const result = checkpoint ? await runner.resume(workflow.workflow, { input }, { checkpoint })
    : await runner.run(workflow.workflow, { input });
  if (result.status !== 'succeeded') {
    throw new Error(result.steps.find(step => step.status === 'failed')?.error ?? `Omega workflow ${result.status}`);
  }
  return maxSeed;
}
