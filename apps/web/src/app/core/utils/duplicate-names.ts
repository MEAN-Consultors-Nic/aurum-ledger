/** Lowercase, no accents, single spaces. */
export function normalizeName(value: string | undefined | null): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Same rule as the API (loan-rules.namesMatch): two names are the same
 * obligation when one equals, contains or is contained by the other; names
 * under four characters only match when equal.
 */
export function namesMatch(a: string | undefined | null, b: string | undefined | null): boolean {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length < 4 || y.length < 4) return false;
  return x.includes(y) || y.includes(x);
}

/**
 * In one fortnight plan: the loan line a recurring-expense line duplicates,
 * if any. Only a hint — nothing is removed automatically.
 */
export function duplicateLoanLine<T extends { source: string; name: string; status?: string }>(
  line: T,
  lines: T[],
): T | null {
  if (line.source !== 'recurring_expense') return null;
  return (
    lines.find(
      (other) => other.source === 'loan' && other.status !== 'carried' && namesMatch(other.name, line.name),
    ) ?? null
  );
}
