/**
 * Parse TLC CFG files for invariant and property declarations.
 *
 * Ported from Python: tlaplus-workflow/scripts/dot-to-json.py (parse_cfg)
 */

export interface CfgResult {
  invariants: string[];
  properties: string[];
}

/** Section keywords of a TLC cfg file. A list of names runs until the next one. */
const CFG_KEYWORDS = new Set([
  "SPECIFICATION",
  "INIT",
  "NEXT",
  "INVARIANT",
  "INVARIANTS",
  "PROPERTY",
  "PROPERTIES",
  "CONSTANT",
  "CONSTANTS",
  "CONSTRAINT",
  "CONSTRAINTS",
  "ACTION_CONSTRAINT",
  "ACTION_CONSTRAINTS",
  "SYMMETRY",
  "VIEW",
  "ALIAS",
  "POSTCONDITION",
  "CHECK_DEADLOCK",
]);

/**
 * Parse a TLC CFG file's content for INVARIANT(S) and PROPERT(Y|IES) declarations.
 *
 * Like TLC, this is whitespace-insensitive: names may follow the keyword on the
 * same line or on later lines, indented or not, with blank lines between them,
 * and run until the next section keyword. `\*` and `(* *)` comments are ignored.
 */
export function parseCfg(content: string): CfgResult {
  const invariants: string[] = [];
  const properties: string[] = [];
  let currentList: string[] | null = null;

  const text = content
    .replace(/\(\*[\s\S]*?\*\)/g, " ")
    .replace(/\\\*.*$/gm, " ");

  for (const token of text.split(/\s+/).filter(Boolean)) {
    if (token === "INVARIANT" || token === "INVARIANTS") {
      currentList = invariants;
    } else if (token === "PROPERTY" || token === "PROPERTIES") {
      currentList = properties;
    } else if (CFG_KEYWORDS.has(token)) {
      currentList = null;
    } else if (currentList !== null) {
      currentList.push(token);
    }
  }

  return { invariants, properties };
}
