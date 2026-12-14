/** Pure helpers for comparing names and phone numbers. */

/** NFC, trim, collapse inner whitespace, upper-case. Apostrophes and hyphens are kept. */
export function normalizeName(s: string): string {
  return s.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
}

/** Digits only. Missing, empty or digit-free values give null. */
export function normalizePhone(s: string | undefined): string | null {
  if (s === undefined) return null;
  const digits = s.replace(/\D/g, "");
  return digits.length > 0 ? digits : null;
}

/** Damerau-Levenshtein distance (optimal string alignment): an adjacent transposition counts as 1. */
export function editDistance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const rows = x.length + 1;
  const cols = y.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) d[i]![0] = i;
  for (let j = 0; j < cols; j++) d[0]![j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = v;
    }
  }
  return d[x.length]![y.length]!;
}
