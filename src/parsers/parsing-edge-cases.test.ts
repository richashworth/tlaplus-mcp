/**
 * Edge cases for the cfg and TLA+ value parsers. TLC's own accepts all of
 * these, so rejecting or misreading them would misreport a user's model.
 */

import { describe, expect, it } from "vitest";
import { parseCfg } from "./cfg.js";
import { parseTlaValue } from "./tla-values.js";

describe("parseCfg edge cases", () => {
  it("ignores a trailing comment after the names", () => {
    const cfg = parseCfg("INVARIANT TypeOK \\* the type invariant\n");
    expect(cfg.invariants).toEqual(["TypeOK"]);
  });

  it("ignores a trailing comment on a bare keyword", () => {
    const cfg = parseCfg("INVARIANTS \\* all of them\n  TypeOK\n  Safety\n");
    expect(cfg.invariants).toEqual(["TypeOK", "Safety"]);
  });

  it("accepts names on the following lines without indentation", () => {
    const cfg = parseCfg("INVARIANTS\nTypeOK\nSafety\nPROPERTY\nLive\n");
    expect(cfg.invariants).toEqual(["TypeOK", "Safety"]);
    expect(cfg.properties).toEqual(["Live"]);
  });

  it("stops a list at the next keyword, not at a blank line", () => {
    const cfg = parseCfg("INVARIANTS\n  A\n\n  B\nSPECIFICATION Spec\n  C\n");
    expect(cfg.invariants).toEqual(["A", "B"]);
  });

  it("does not mistake other sections for invariants", () => {
    const cfg = parseCfg(
      "SPECIFICATION Spec\nCONSTANTS\n  N = 3\nINVARIANT Inv\nSYMMETRY Sym\n",
    );
    expect(cfg.invariants).toEqual(["Inv"]);
    expect(cfg.properties).toEqual([]);
  });

  it("reads Windows line endings", () => {
    const cfg = parseCfg("INVARIANTS\r\n  A\r\n  B\r\nPROPERTY P\r\n");
    expect(cfg.invariants).toEqual(["A", "B"]);
    expect(cfg.properties).toEqual(["P"]);
  });

  it("handles a file with no declarations", () => {
    expect(parseCfg("SPECIFICATION Spec\n")).toEqual({
      invariants: [],
      properties: [],
    });
    expect(parseCfg("")).toEqual({ invariants: [], properties: [] });
  });
});

describe("parseTlaValue edge cases", () => {
  it("reads strings containing escaped quotes and backslashes", () => {
    expect(parseTlaValue('"say \\"hi\\""')).toBe('say "hi"');
    expect(parseTlaValue('"a\\\\b"')).toBe("a\\b");
  });

  it("reads strings that look like syntax", () => {
    expect(parseTlaValue('"}, ]"')).toBe("}, ]");
    expect(parseTlaValue('{"a,b", "c"}')).toEqual(
      expect.arrayContaining(["a,b", "c"]),
    );
  });

  it("reads negative numbers", () => {
    expect(parseTlaValue("-5")).toBe(-5);
  });

  it("does not silently round integers beyond 2^53", () => {
    const value = parseTlaValue("9007199254740993");
    // Either an exact representation or a string; never the rounded number.
    expect(value).not.toBe(9007199254740992);
  });

  it("reads nested records, sequences and functions", () => {
    expect(parseTlaValue("[a |-> 1, b |-> <<2, 3>>]")).toEqual({
      a: 1,
      b: [2, 3],
    });
    expect(parseTlaValue('(1 :> "x" @@ 2 :> "y")')).toBeTruthy();
  });

  it("reads the empty set, sequence and record-less function", () => {
    expect(parseTlaValue("{}")).toEqual([]);
    expect(parseTlaValue("<<>>")).toEqual([]);
  });
});
