/**
 * Deterministic JSON serialization: object keys are sorted recursively while
 * array order is preserved. Identical payloads always hash to the same value,
 * regardless of the order the client serialized their fields in.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalize(item));
  }

  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) {
        sorted[key] = normalize(source[key]);
      }
    }
    return sorted;
  }

  return value;
}
