import type { ZodType } from 'zod';
import type { FieldError } from '@orderbridge/contracts';
import { problems } from './problem.js';

function pointer(path: readonly PropertyKey[]): string {
  return '/' + path.map((part) => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
}

/**
 * Parses untrusted input with a strict schema. Unknown fields fail with 422 `UNKNOWN_FIELD`
 * (mass-assignment guard, SEC-011); other failures with 422 `VALIDATION_FAILED`.
 * Messages describe the rule, never the submitted value.
 */
export function parseInput<T>(
  schema: ZodType<T>,
  input: unknown,
  base: readonly PropertyKey[] = [],
): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;

  const errors: FieldError[] = [];
  let unknownField = false;
  for (const issue of result.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      unknownField = true;
      for (const key of issue.keys) {
        errors.push({
          pointer: pointer([...base, ...issue.path, key]),
          code: 'UNKNOWN_FIELD',
          message: 'This field is not allowed.',
        });
      }
      continue;
    }
    errors.push({
      pointer: pointer([...base, ...issue.path]),
      code: issue.code.toUpperCase(),
      message: issue.message,
    });
  }
  throw problems.validation(errors, unknownField ? 'UNKNOWN_FIELD' : 'VALIDATION_FAILED');
}
