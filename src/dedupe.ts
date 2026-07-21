const CORP_SUFFIXES = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "co", "corp", "corporation",
  "company", "group", "holdings", "llp", "lp", "plc",
]);

const STOPWORDS = new Set(["the", "and", "of", "&"]);

export function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

export function domainFromEmail(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at === -1) return null;
  return normalizeDomain(email.slice(at + 1));
}

export function normalizeCompanyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[.,'"()]/g, "")
    .replace(/[-_/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tokens worth searching/comparing on -- drops generic corp suffixes and stopwords so
 *  "Acme Wholesale Co" and "Acme Wholesale LLC" are recognized as candidates for each other. */
export function significantTokens(name: string): string[] {
  return normalizeCompanyName(name)
    .split(" ")
    .filter((t) => t.length > 1 && !CORP_SUFFIXES.has(t) && !STOPWORDS.has(t));
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function levenshteinRatio(a: string, b: string): number {
  if (a.length === 0 && b.length === 0) return 1;
  const distance = levenshtein(a, b);
  return 1 - distance / Math.max(a.length, b.length);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const t of a) if (b.has(t)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Combined name similarity in [0, 1]: average of token-set Jaccard and whole-string
 * Levenshtein ratio (on normalized names). Jaccard alone falsely rewards short/generic
 * overlapping words; Levenshtein alone is thrown off by suffix noise ("Co" vs "LLC") --
 * averaging both damps either failure mode.
 */
export function nameSimilarity(a: string, b: string): number {
  const normA = normalizeCompanyName(a);
  const normB = normalizeCompanyName(b);
  const tokensA = new Set(significantTokens(a));
  const tokensB = new Set(significantTokens(b));
  return (jaccard(tokensA, tokensB) + levenshteinRatio(normA, normB)) / 2;
}

/** Threshold above which a name match is worth flagging for human review (never auto-merge). */
export const NAME_MATCH_REVIEW_THRESHOLD = 0.6;

export interface NameMatchCandidate {
  id: string;
  name: string;
  score: number;
}

export function findBestNameMatch<T extends { id: string; name: string }>(
  applicationName: string,
  candidates: T[],
): NameMatchCandidate | null {
  let best: NameMatchCandidate | null = null;
  for (const candidate of candidates) {
    const score = nameSimilarity(applicationName, candidate.name);
    if (score >= NAME_MATCH_REVIEW_THRESHOLD && (!best || score > best.score)) {
      best = { id: candidate.id, name: candidate.name, score };
    }
  }
  return best;
}
