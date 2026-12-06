/**
 * Edge cases for path confinement and the extra_args allowlist that the
 * main suites do not cover. These guard the security boundary, so each case
 * names the attack or mistake it stands for.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { allowedRoots, resolveReadPath, resolveWritePath } from "./paths.js";
import { sanitizeExtraArgs } from "./process.js";

describe("path confinement edge cases", () => {
  const originalRoots = process.env.TLAPLUS_MCP_ROOTS;
  let base: string;
  let root: string;

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "tlaplus-mcp-hard-")));
    root = join(base, "root");
    mkdirSync(root);
    process.env.TLAPLUS_MCP_ROOTS = root;
  });

  afterEach(() => {
    if (originalRoots === undefined) delete process.env.TLAPLUS_MCP_ROOTS;
    else process.env.TLAPLUS_MCP_ROOTS = originalRoots;
    rmSync(base, { recursive: true, force: true });
  });

  it("refuses a sibling directory that shares the root's name as a prefix", () => {
    const evil = join(base, "root-evil");
    mkdirSync(evil);
    writeFileSync(join(evil, "Spec.tla"), "");
    expect(() => resolveReadPath(join(evil, "Spec.tla"), "spec")).toThrow(
      /outside the allowed roots/,
    );
    expect(() => resolveWritePath(join(evil, "new.txt"), "out")).toThrow(
      /outside the allowed roots/,
    );
  });

  it("refuses a path that climbs out of the root with ..", () => {
    mkdirSync(join(base, "outside"));
    writeFileSync(join(base, "outside", "secret.tla"), "");
    const sneaky = join(root, "..", "outside", "secret.tla");
    expect(() => resolveReadPath(sneaky, "spec")).toThrow(
      /outside the allowed roots/,
    );
  });

  it("allows the root itself and a .. that stays inside it", () => {
    mkdirSync(join(root, "a"));
    writeFileSync(join(root, "Spec.tla"), "");
    expect(resolveReadPath(root, "dir")).toBe(root);
    expect(resolveReadPath(join(root, "a", "..", "Spec.tla"), "spec")).toBe(
      join(root, "Spec.tla"),
    );
  });

  it("accepts a root written with a trailing slash", () => {
    process.env.TLAPLUS_MCP_ROOTS = root + "/";
    writeFileSync(join(root, "Spec.tla"), "");
    expect(resolveReadPath(join(root, "Spec.tla"), "spec")).toBe(
      join(root, "Spec.tla"),
    );
  });

  it("ignores empty entries in TLAPLUS_MCP_ROOTS", () => {
    process.env.TLAPLUS_MCP_ROOTS = [root, "", ""].join(delimiter);
    expect(allowedRoots()).toEqual([root]);
  });

  it("rejects a relative entry in TLAPLUS_MCP_ROOTS", () => {
    process.env.TLAPLUS_MCP_ROOTS = ["relative/dir", root].join(delimiter);
    expect(() => allowedRoots()).toThrow(/must be absolute/);
  });

  it("grants nothing when every root is missing", () => {
    process.env.TLAPLUS_MCP_ROOTS = join(base, "does-not-exist");
    expect(allowedRoots()).toEqual([]);
    expect(() => resolveWritePath(join(root, "x.txt"), "out")).toThrow(
      /outside the allowed roots/,
    );
  });

  it("fails cleanly, without crashing, on a path containing a null byte", () => {
    expect(() => resolveReadPath(join(root, "Spec\0.tla"), "spec")).toThrow();
    expect(() => resolveWritePath(join(root, "out\0.txt"), "out")).toThrow();
  });
});

describe("extra_args allowlist edge cases", () => {
  const rejects = (args: string[]) =>
    expect(() => sanitizeExtraArgs(args)).toThrow();
  const accepts = (args: string[]) =>
    expect(sanitizeExtraArgs(args)).toEqual(args);

  it("refuses JVM options and class-path tricks", () => {
    for (const flag of [
      "-Dfoo=bar",
      "-XX:+UnlockDiagnosticVMOptions",
      "-Xmx64g",
      "-jar",
      "-cp",
      "-classpath",
      "-javaagent:/tmp/x.jar",
    ]) {
      rejects([flag]);
    }
  });

  it("refuses flags that name a path, in either spelling", () => {
    rejects(["-config=/etc/passwd"]);
    rejects(["-config", "/etc/passwd"]);
    rejects(["-metadir", "/tmp/x"]);
    rejects(["-dump", "dot", "/tmp/x.dot"]);
    rejects(["-userFile", "/tmp/out"]);
  });

  it("is case-sensitive about flags", () => {
    rejects(["-DEADLOCK"]);
    rejects(["-Deadlock"]);
  });

  it("does not accept a flag as the value of another flag", () => {
    rejects(["-workers", "-deadlock"]);
    rejects(["-seed", "-simulate"]);
  });

  it("rejects values with whitespace, newlines or non-ASCII digits", () => {
    rejects(["-workers", " 4"]);
    rejects(["-workers", "4 "]);
    rejects(["-workers", "4\n"]);
    rejects(["-depth", "١٢"]); // Arabic-Indic digits
    rejects(["-depth", "1e3"]);
  });

  it("rejects zero and negative values where a positive number is needed", () => {
    rejects(["-workers", "0"]);
    rejects(["-maxSetSize", "0"]);
    rejects(["-coverage", "0"]);
    rejects(["-simulate", "num=0"]);
    rejects(["-depth", "-1"]);
  });

  it("accepts the documented value shapes", () => {
    accepts(["-workers", "auto"]);
    accepts(["-seed", "-5"]);
    accepts(["-fpmem", "0.5"]);
    accepts(["-depth", "0"]);
    accepts(["-simulate", "num=3"]);
  });

  it("rejects fractional forms that are not numbers", () => {
    rejects(["-fpmem", ".5"]);
    rejects(["-fpmem", "1."]);
  });

  it("allows repeating a flag, and keeps the order", () => {
    accepts(["-workers", "2", "-workers", "4"]);
  });
});
