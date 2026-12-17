/**
 * Normalize an email address for canonical identity matching.
 * Preserves plus tags and provider-specific local-part punctuation (such as dots),
 * while trimming surrounding whitespace and lowercasing.
 */
export function normalizeEmailAddress(raw: string): string {
  return raw.trim().toLowerCase();
}
