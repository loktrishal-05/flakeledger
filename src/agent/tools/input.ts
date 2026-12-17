import type { Tool } from './types.ts';

export const text = { type: 'string', minLength: 1 };
export const positive = (value?: number) => ({ type: 'integer', minimum: 1, default: value });

type Field = typeof text | ReturnType<typeof positive> | { type: 'boolean' };

function valid(type: string, value: unknown) {
  if (type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  if (type === 'boolean') return typeof value === 'boolean';
  return typeof value === 'string' && !!value.trim() && !value.includes('\0');
}

// Keep runtime checks and the model-facing schema on the same field definitions.
export function inputs<I>(properties: Record<string, Field>, required: string[] = []): Pick<Tool<I>, 'parameters' | 'validate'> {
  return {
    parameters: { type: 'object', properties, required, additionalProperties: false },
    validate(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { ok: false, error: 'Expected an object' };
      }
      const value = Object.fromEntries(Object.entries(input));
      for (const key of required) {
        if (!Object.hasOwn(value, key)) return { ok: false, error: `Missing ${key}` };
      }
      for (const [key, item] of Object.entries(value)) {
        if (!Object.hasOwn(properties, key) || !valid(properties[key]!.type, item)) {
          return { ok: false, error: `Invalid ${key}` };
        }
      }
      return { ok: true, value: value as I };
    },
  };
}
