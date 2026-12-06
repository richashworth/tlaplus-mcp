/**
 * End-to-end tests: every case runs the real tla2tools.jar through the MCP
 * server. They skip when no JVM or jar is available (see harness.ts).
 *
 * Fixtures live in test/fixtures and are copied into a temporary root per run.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { jarAvailable, startE2E, type E2E } from "./harness.js";

describe.skipIf(!jarAvailable)("real TLC/SANY end to end", () => {
  let e: E2E;
  let n = 0;
  const out = () => join(e.dir, `tlc-out-${n++}.txt`);
  const f = (name: string) => join(e.dir, name);

  beforeAll(async () => {
    e = await startE2E();
    e.stage(
      "Counter.tla",
      "Counter.cfg",
      "CounterInvariantViolation.cfg",
      "CounterLiveness.cfg",
      "Terminal.tla",
      "Terminal.cfg",
      "Broken.tla",
    );
  });

  afterAll(async () => {
    await e.close();
  });

  describe("tlc_check", () => {
    it("reports success for a clean spec", async () => {
      const r = await e.call("tlc_check", {
        tla_file: f("Counter.tla"),
        output_file: out(),
      });
      expect(r.data.status).toBe("success");
      expect(r.data.distinct_states).toBe(4);
      expect(r.data.violations).toEqual([]);
    });

    it("reports an invariant violation with its name and trace length", async () => {
      const r = await e.call("tlc_check", {
        tla_file: f("Counter.tla"),
        cfg_file: f("CounterInvariantViolation.cfg"),
        output_file: out(),
      });
      expect(r.data.status).toBe("violation");
      expect(r.data.violations[0]).toMatchObject({
        type: "invariant",
        name: "Small",
        traceLength: 4,
      });
    });

    it("reports a temporal violation", async () => {
      const r = await e.call("tlc_check", {
        tla_file: f("Counter.tla"),
        cfg_file: f("CounterLiveness.cfg"),
        output_file: out(),
      });
      expect(r.data.status).toBe("violation");
      expect(r.data.violations[0].type).toBe("temporal");
    });

    it("reports deadlock by default and not when disabled", async () => {
      const on = await e.call("tlc_check", {
        tla_file: f("Terminal.tla"),
        output_file: out(),
      });
      expect(on.data.status).toBe("violation");
      expect(on.data.violations[0].type).toBe("deadlock");

      const off = await e.call("tlc_check", {
        tla_file: f("Terminal.tla"),
        deadlock: false,
        output_file: out(),
      });
      expect(off.data.status).toBe("success");
    });

    it("writes the raw TLC output to output_file", async () => {
      const file = out();
      await e.call("tlc_check", {
        tla_file: f("Counter.tla"),
        output_file: file,
      });
      expect(e.read(file)).toContain("Model checking completed");
    });
  });

  describe("tlc_coverage", () => {
    it("reports every action with a count", async () => {
      const r = await e.call("tlc_coverage", {
        tla_file: f("Counter.tla"),
      });
      expect(r.data.status).toBe("success");
      const actions = r.data.coverage.map((c: any) => c.action);
      expect(actions).toEqual(expect.arrayContaining(["Init", "Next"]));
    });

    it("treats a terminal state as a deadlock unless deadlock is false", async () => {
      const on = await e.call("tlc_coverage", { tla_file: f("Terminal.tla") });
      expect(on.data.status).toBe("violation");

      const off = await e.call("tlc_coverage", {
        tla_file: f("Terminal.tla"),
        deadlock: false,
      });
      expect(off.data.status).toBe("success");
      expect(off.data.coverage.length).toBeGreaterThan(0);
    });
  });

  describe("tlc_simulate", () => {
    it("counts the states it generated", async () => {
      const r = await e.call("tlc_simulate", { tla_file: f("Counter.tla") });
      expect(r.data.status).toBe("success");
      // Simulation mode prints only a progress line, with -1 distinct states.
      expect(r.data.states_found).toBeGreaterThan(0);
    });
  });

  describe("tla_parse", () => {
    it("accepts valid syntax", async () => {
      const r = await e.call("tla_parse", { tla_file: f("Counter.tla") });
      expect(r.data).toMatchObject({ status: "success", valid: true });
    });

    it("reports a syntax error with its location", async () => {
      const r = await e.call("tla_parse", { tla_file: f("Broken.tla") });
      expect(r.data.status).toBe("error");
      expect(r.data.valid).toBe(false);
      const located = r.data.errors.find((x: any) => x.location);
      expect(located.location).toMatchObject({ line: 5, col: 1 });
    });
  });

  describe("tla_evaluate", () => {
    it("evaluates a constant expression", async () => {
      const r = await e.call("tla_evaluate", {
        expression: "{1, 2} \\cup {3}",
      });
      expect(r.data).toMatchObject({ status: "success", result: "{1, 2, 3}" });
    });

    it("reports an unknown operator as an error", async () => {
      const r = await e.call("tla_evaluate", { expression: "NoSuchOp + 1" });
      expect(r.data.status).toBe("error");
      expect(r.data.error).toContain("Unknown operator");
    });
  });
});
