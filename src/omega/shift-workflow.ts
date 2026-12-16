import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, agentStep,
  createProviderFromModel, defineWorkflow, tool, toolStep, type AgentWorkflowCheckpoint,
} from '@future-agi/omega-core';
import { classify } from '../classify.ts';
import type { LedgerRecord } from '../ledger.ts';
import { buildReport } from '../report.ts';
import { readAttempts, writeRunJson } from '../run-data.ts';
import { createCrew, verifierTarget } from './crew.ts';

interface Slice {
  runDir: string;
  model: string;
  history?: LedgerRecord[];
  event(action: string, fields: object): void;
  attempts(): Promise<void>;
  afterCheckpoint(): void;
}

function counts(runDir: string) {
  const unique = new Map(readAttempts(runDir).map(row => [row.runKey, row]));
  const verdicts: Record<string, number> = {};
  for (const { verdict } of classify([...unique.values()])) {
    verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  }
  const prose = !unique.size ? 'No attempts were recorded.' : verdicts.intermittent
    ? 'Intermittent failures were observed.' : 'No intermittent failures were observed.';
  return { attempts: unique.size, verdicts, prose };
}

function loadCheckpoint(path: string, history: LedgerRecord[]) {
  // The ledger is synced first. Repair a crash between append and atomic rename.
  const last = history.findLast(e => e.action === 'workflow.checkpointed' ||
    e.action === 'shift_finished' || e.action === 'shift_stopped');
  // Only a closed shift gets a fresh budget for another batch. A crash after
  // Omega's final checkpoint but before closing the shift still needs recovery.
  if (last?.action !== 'workflow.checkpointed') return;
  const latest = last.checkpoint as AgentWorkflowCheckpoint;
  if (existsSync(path)) {
    const saved: AgentWorkflowCheckpoint = JSON.parse(readFileSync(path, 'utf8'));
    if (isDeepStrictEqual(saved, latest)) return saved;
  }
  writeRunJson(path, latest);
  return latest;
}

export async function runWorkflowSlice(slice: Slice) {
  const { runDir, model, event, history } = slice;
  const path = join(runDir, 'omega-checkpoint.json');
  const checkpoint = history && loadCheckpoint(path, history);
  const input = checkpoint?.state.input ?? randomUUID();
  const crew = createCrew(model);
  type Role = keyof typeof crew;
  function handoff(from: Role, to: Role) {
    if (!crew[from].spec.handoffs?.includes(to)) throw new Error('Undeclared handoff');
    if (!history?.some(e => e.action === 'handoff' && e.slice === input && e.from === from && e.to === to)) {
      event('handoff', { role: from, from, to, slice: input });
    }
  }

  const workflow = defineWorkflow({ name: 'hunter-shift', steps: [
    toolStep('attempts', tool({ name: 'run_attempts', description: 'Run unfinished seeded files.', inputSchema: {},
      async execute() {
        await slice.attempts();
        return 'complete';
      } })),
    toolStep('classify', tool({ name: 'classify', description: 'Count ledger verdicts.', inputSchema: {},
      execute() {
        const result = counts(runDir);
        handoff('hunter', 'fixer');
        return result;
      } })),
    toolStep('fixer', tool({ name: 'fixer', description: 'Placeholder for patch proposals.', inputSchema: {},
      execute() {
        handoff('fixer', 'verifier');
        return 'not yet implemented';
      } })),
    toolStep('verifier', tool({ name: 'verifier', description: 'Placeholder for execution checks.', inputSchema: {},
      execute() {
        handoff('verifier', verifierTarget(false, 1));
        return 'not yet implemented';
      } })),
    agentStep('reporter', crew.reporter, { inputFrom: model === 'echo' ? 'nodes.classify.content.prose' : 'nodes.classify.content' }),
    toolStep('report', tool({ name: 'write_report', description: 'Write the ledger-based report.', inputSchema: { summary: 'string' },
      execute({ summary }) {
        if (!history?.some(e => e.action === 'report_summary' && e.slice === input)) {
          event('report_summary', { role: 'reporter', slice: input, summary: String(summary).slice(0, 240) });
        }
        buildReport(runDir);
        return 'morning-report.md';
      } }), { arguments: { summary: '{{nodes.reporter.content}}' } }),
  ] });
  const tools = new ToolRegistry();
  for (const definition of workflow.tools) tools.register(definition);
  const providers = model === 'echo' ? undefined : new ProviderRegistry().register(createProviderFromModel(model));
  const runner = new AgentWorkflowRunner({
    journal: false, // In-flight tools reconcile against FlakeLedger's own durable keys.
    runtime: new OmegaRuntime({ tools, providers }), agents: Object.values(crew).map(a => a.spec),
    onEvent({ kind, checkpoint }) {
      if (kind !== 'workflow.checkpointed' || !checkpoint) return;
      event(kind, { role: 'omega', checkpointId: checkpoint.id, checkpoint });
      writeRunJson(path, checkpoint);
      slice.afterCheckpoint();
    },
  });
  const result = checkpoint ? await runner.resume(workflow.workflow, { input }, { checkpoint })
    : await runner.run(workflow.workflow, { input });
  if (result.status !== 'succeeded') {
    throw new Error(result.steps.find(step => step.status === 'failed')?.error ?? `Omega workflow ${result.status}`);
  }
}
