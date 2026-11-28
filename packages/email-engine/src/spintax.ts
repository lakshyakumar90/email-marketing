/**
 * Resolves nested or flat spintax blocks like "{Hi|Hello|Hey} {{first_name}}"
 * so outbound cold emails vary naturally across recipients without template fingerprinting.
 * Supports optional deterministic seed (e.g. recipientId) for reproducible retries.
 */
export function resolveSpintax(input: string, seed?: string): string {
  let hash = 0;
  if (seed) {
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
  }
  let counter = 0;

  // Avoid touching Handlebars {{merge_tags}} by only matching single-brace {a|b} containing a pipe
  const spintaxRegex = /(?<!\{)\{([^{}]+?\|[^{}]+?)\}(?!\})/g;
  let output = input;
  let guard = 0;

  while (spintaxRegex.test(output) && guard < 10) {
    guard++;
    output = output.replace(spintaxRegex, (_match, group: string) => {
      const options = group.split('|');
      const idx = seed
        ? (hash + counter++) % options.length
        : Math.floor(Math.random() * options.length);
      return options[idx] ?? options[0];
    });
  }
  return output;
}
