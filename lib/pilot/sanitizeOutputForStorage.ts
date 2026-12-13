/**
 * Strip client data from a run's final output before it is stored.
 *
 * Moved out of `StateManager` unchanged (2026-12-13) so it can be tested
 * without a database, with one addition: a step whose WHOLE output is an
 * array (a scatter-gather's gathered results).
 *
 * That case used to walk the array's indexes as if they were field names, so:
 *   - an empty array was stored as `{}` and a 3-item array as `{0,1,2}`, and
 *     `ExecutionResultsBuilder` counted either as ONE item. The refund agent's
 *     history read "found 0, handled 1" every day (ClickUp 1gaepaw0j74,
 *     1gaepaw1dcz).
 *   - an array of plain values (strings, numbers) was stored value by value,
 *     which is exactly the client data this function exists to keep out.
 *
 * A top-level array is now stored as `{ type, count, sample_keys }`, the same
 * shape a nested array already gets, so it is counted by its length and keeps
 * field names only, never values.
 */

// Step outputs are arbitrary plugin data; their shape is unknown by design.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyOutput = any;

function arraySummary(value: unknown[]): { count: number; type: 'array'; sample_keys: string[] } {
  const first = value[0];
  return {
    count: value.length,
    type: 'array',
    sample_keys:
      value.length > 0 && typeof first === 'object' && first !== null
        ? Object.keys(first).slice(0, 5) // First 5 keys for structure info
        : [],
  };
}

export function sanitizeOutputForStorage(finalOutput: AnyOutput): AnyOutput {
  if (!finalOutput || typeof finalOutput !== 'object') {
    return finalOutput;
  }

  const sanitized: AnyOutput = {};

  Object.keys(finalOutput).forEach((stepKey) => {
    const stepData = finalOutput[stepKey];

    if (!stepData || typeof stepData !== 'object') {
      sanitized[stepKey] = stepData;
      return;
    }

    // The whole step output is an array: count it, keep field names only.
    if (Array.isArray(stepData)) {
      sanitized[stepKey] = arraySummary(stepData);
      return;
    }

    // Extract only metadata, not actual data
    const stepMetadata: AnyOutput = {};

    Object.keys(stepData).forEach((key) => {
      const value = stepData[key];

      // If it's an array, store count and type info, not actual data
      if (Array.isArray(value)) {
        stepMetadata[key] = arraySummary(value);
      }
      // If it's a primitive value or small object, keep it
      else if (typeof value !== 'object' || value === null) {
        stepMetadata[key] = value;
      }
      // If it's an object, store only its structure
      else {
        stepMetadata[key] = {
          type: 'object',
          keys: Object.keys(value).slice(0, 10), // First 10 keys
        };
      }
    });

    sanitized[stepKey] = stepMetadata;
  });

  return sanitized;
}
