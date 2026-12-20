/**
 * Parse a server timestamp. The backend sends naive UTC (`.isoformat()` with no
 * `Z` or offset); `new Date()` would read those as local time, so treat a string
 * without an offset as UTC. Returns null for anything missing or invalid.
 */
export function parseServerDate(value: string | null | undefined): Date | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const d = new Date(hasOffset ? value : `${value}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
