/**
 * End-to-end tests for process handling: timeouts, cancellation, concurrency.
 * They run the real jar, and skip without one (see harness.ts).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { jarAvailable, startE2E, type E2E } from "./harness.js";

/** Java processes whose command line mentions `needle`. */
function javaProcesses(needle: string): string[] {
  const ps = execFileSync("ps", ["-axo", "pid,command"]).toString();
  return ps
    .split("\n")
    .filter((l) => l.includes("tlc2.TLC") && l.includes(needle));
}

/** Wait until no Java process mentions `needle`, or give up after `ms`. */
async function waitForNoJava(needle: string, ms = 5000): Promise<string[]> {
  const deadline = Date.now() + ms;
  let left = javaProcesses(needle);
  while (left.length > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    left = javaProcesses(needle);
  }
  return left;
}

describe.skipIf(!jarAvailable)("process handling with the real jar", () => {
  let e: E2E;
  const f = (name: string) => join(e.dir, name);

  beforeAll(async () => {
    e = await startE2E();
    e.stage("Unbounded.tla", "Unbounded.cfg", "Counter.tla", "Counter.cfg");
  });

  afterAll(async () => {
    await e.close();
  });

  it("kills TLC when the timeout expires, and reports it", async () => {
    const previous = process.env.TLC_TIMEOUT;
    process.env.TLC_TIMEOUT = "2";
    try {
      const started = Date.now();
      const r = await e.call("tlc_check", {
        tla_file: f("Unbounded.tla"),
        output_file: f("timeout.txt"),
      });
      expect(Date.now() - started).toBeLessThan(15_000);
      expect(r.data.status).toBe("error");
      expect(JSON.stringify(r.data.errors)).toContain("timeout exceeded");
    } finally {
      if (previous === undefined) delete process.env.TLC_TIMEOUT;
      else process.env.TLC_TIMEOUT = previous;
    }
    expect(await waitForNoJava(e.dir)).toEqual([]);
  });

  it("stops TLC when the client cancels the request", async () => {
    const ac = new AbortController();
    const call = e.call(
      "tlc_check",
      { tla_file: f("Unbounded.tla"), output_file: f("cancel.txt") },
      { signal: ac.signal },
    );
    // Let TLC start.
    const start = Date.now();
    while (javaProcesses(e.dir).length === 0 && Date.now() - start < 10_000) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(javaProcesses(e.dir).length).toBeGreaterThan(0);

    ac.abort();
    await expect(call).rejects.toThrow();
    // Without cancellation this would run for the full TLC_TIMEOUT (300 s).
    expect(await waitForNoJava(e.dir)).toEqual([]);
  });

  it("runs several checks in one directory at once", async () => {
    const results = await Promise.all(
      [0, 1, 2, 3].map((i) =>
        e.call("tlc_check", {
          tla_file: f("Counter.tla"),
          generate_states: true,
          output_file: f(`concurrent-${i}.txt`),
        }),
      ),
    );
    for (const r of results) {
      expect(r.data.status).toBe("success");
      expect(r.data.distinct_states).toBe(4);
    }
  });
});
