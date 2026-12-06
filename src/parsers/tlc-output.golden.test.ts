/**
 * Parser tests against real TLC 2.19 `-tool` output (test/golden/*.txt).
 *
 * The other parser tests use hand-written output, which cannot notice when TLC
 * changes its format or when we mis-remember it (the simulation progress code
 * was once guessed wrong that way). These files were captured from tla2tools
 * v1.7.4 running the specs in test/fixtures, with temp paths scrubbed. They do
 * not need Java, so they run everywhere.
 *
 * To refresh one after upgrading the pinned jar, re-run TLC as the matching
 * tool does (see the e2e tests) and replace the file.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGraphFromTraces, parseTlcOutput } from "./tlc-output.js";

const golden = (name: string): string =>
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../test/golden", name),
    "utf-8",
  );

describe("parseTlcOutput on real TLC output", () => {
  it("clean run", () => {
    const r = parseTlcOutput(golden("clean.txt"));
    expect(r.success).toBe(true);
    expect(r.violations).toEqual([]);
    expect(r.statesFound).toBe(5);
    expect(r.statesDistinct).toBe(4);
  });

  it("invariant violation", () => {
    const r = parseTlcOutput(golden("invariant.txt"));
    expect(r.success).toBe(false);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0]).toMatchObject({ type: "invariant", name: "Small" });
    expect(r.violations[0].traceLength).toBe(4);
    expect(r.statesDistinct).toBe(4);
  });

  it("temporal property violation", () => {
    const r = parseTlcOutput(golden("liveness.txt"));
    expect(r.success).toBe(false);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].type).toBe("temporal");
  });

  it("deadlock", () => {
    const r = parseTlcOutput(golden("deadlock.txt"));
    expect(r.success).toBe(false);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].type).toBe("deadlock");
  });

  it("simulation reports states generated but no distinct count", () => {
    const r = parseTlcOutput(golden("simulate.txt"));
    expect(r.statesFound).toBe(101);
    expect(r.statesDistinct).toBeUndefined();
  });
});

describe("buildGraphFromTraces on real TLC output", () => {
  it("builds the counterexample path from an invariant violation", () => {
    const g = buildGraphFromTraces(golden("invariant.txt"));
    expect(Object.keys(g.states)).toHaveLength(4);
    expect(g.violations).toHaveLength(1);
    expect(g.violations[0].trace).toHaveLength(4);
    expect(g.initialStateId).toBeTruthy();
  });
});
