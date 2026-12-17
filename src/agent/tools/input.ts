import type { Tool } from './types.ts';

export const text = { type: 'string', minLength: 1 };
export const positive = (value?: number) => ({ type: 'integer', minimum: 1, default: value });

// Optional strings carry no minLength: models often send "" for "not given", and strict providers
// (Groq) reject the whole call when a schema constraint fails. Empty optional values are dropped below.
export const optionalText = { type: 'string' };
export const content = { type: 'string', minLength: 0 };
export const nonemptyContent = { type: 'string', minLength: 1 };
type Integer = ReturnType<typeof positive> & { maximum?: number };
type Field = typeof text | typeof optionalText | Integer | { type: 'boolean' }
  | { type: 'string'; enum: readonly string[] }
  | { type: 'array'; items: Integer | typeof text; minItems?: number; maxItems: number };

function valid(field: Field, value: unknown): boolean {
  const { type } = field;
  if (field === optionalText) return typeof value === 'string' && !value.includes('\0');
  if ('enum' in field) return typeof value === 'string' && field.enum.includes(value);
  if ('items' in field) return Array.isArray(value) && value.length >= (field.minItems ?? 0)
    && value.length <= field.maxItems && Array.from(value).every(item => valid(field.items, item));
  if ('minimum' in field) return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= field.minimum && value <= (field.maximum ?? Number.MAX_SAFE_INTEGER);
  if ('minLength' in field && field !== text) return typeof value === 'string' && value.length >= field.minLength;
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
      const value = Object.fromEntries(Object.entries(input).filter(([key, item]) =>
        required.includes(key) || (item !== null && item !== '')));
      for (const key of required) {
        if (!Object.hasOwn(value, key)) return { ok: false, error: `Missing ${key}` };
      }
      for (const [key, item] of Object.entries(value)) {
        if (!Object.hasOwn(properties, key) || !valid(properties[key]!, item)) {
          return { ok: false, error: `Invalid ${key}` };
        }
      }
      return { ok: true, value: value as I };
    },
  };
}
