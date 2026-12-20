import { modelErrorHttpStatus, type ModelProvider } from '@future-agi/omega-core';
import { isRecord } from '../config/schema.ts';
import { scrub } from '../ledger.ts';
import { retryRequests } from './rate-limit.ts';

// Omega prefixes the HTTP response body with the provider name and status.
function details(error: Record<string, unknown>, message: string) {
  if (isRecord(error.error)) return error.error;
  const start = message.indexOf('{');
  if (start >= 0) {
    try {
      const body: unknown = JSON.parse(message.slice(start));
      if (isRecord(body)) return isRecord(body.error) ? body.error : body;
    } catch {
      // Plain validation messages can also contain braces.
    }
  }
  return error;
}

function rejection(error: unknown) {
  if (!isRecord(error)) return;
  const status = modelErrorHttpStatus(error);
  if (status !== 400 && status !== 500) return;
  const message = String(error.message ?? '');
  const fields = details(error, message);
  // Omega assigns 500 when a streaming error payload has no numeric status.
  if (status === 500 && fields.code !== 'tool_use_failed') return;
  const reason = String(fields.message ?? message);
  if (![fields.code, error.code].includes('tool_use_failed') &&
      !reason.toLowerCase().includes('tool call validation failed')) return;
  return scrub(reason || 'tool_use_failed');
}

export function withToolCorrections(model: ModelProvider, signal: AbortSignal, report: (message: string) => void) {
  let corrections = 0;
  let first: string | undefined;
  return retryRequests(model, () => async (error, request) => {
    signal.throwIfAborted();
    request.signal?.throwIfAborted();
    const reason = rejection(error);
    if (reason === undefined) throw error;
    first ??= reason;
    if (corrections >= 2) throw new Error(first);
    corrections++;
    const content = 'Your last tool call was rejected: ' + reason.slice(0, 300)
      + '. Call the tool again using exactly its schema.';
    report('tool call rejected by provider, asking the model to correct');
    signal.throwIfAborted();
    return { ...request, messages: [...request.messages, { role: 'user', content }] };
  }, { allowStreamMetadata: true });
}
