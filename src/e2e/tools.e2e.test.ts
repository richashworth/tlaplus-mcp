/**
 * End-to-end tests: every case runs the real tla2tools.jar through the MCP
 * server. They skip when no JVM or jar is available (see harness.ts).
 *
 * Fixtures live in test/fixtures and are copied into a temporary root per run.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jarAvailable, startE2E, type E2E, type Json } from "./harness.js";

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
      "PcalCounter.tla",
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

    it("evaluates a multi-line expression", async () => {
      const r = await e.call("tla_evaluate", { expression: "1 +\n  2" });
      expect(r.data).toMatchObject({ status: "success", result: "3" });
    });

    it("rejects an unknown module", async () => {
      const r = await e.call("tla_evaluate", {
        expression: "1",
        imports: ["NoSuchModule"],
      });
      expect(r.data.status).toBe("error");
    });

    // tla_evaluate splices the expression into a generated spec, so whatever
    // operators the pinned jar offers are reachable by the caller. These fail
    // if an upgrade ever makes file or command access available: stop and
    // review path confinement before changing them.
    it.each([
      ["file write", 'Serialize(1, "/tmp/tlaplus-mcp-probe", [])'],
      ["file read", 'Deserialize("/etc/hosts", [])'],
    ])("cannot reach a %s operator", async (_name, expression) => {
      const r = await e.call("tla_evaluate", { expression });
      expect(r.data.status).toBe("error");
      expect(r.data.error).toContain("Unknown operator");
    });

    it.each(["IOUtils", "CSV", "Json"])(
      "does not ship the %s module",
      async (module) => {
        const r = await e.call("tla_evaluate", {
          expression: "1",
          imports: [module],
        });
        expect(r.data.status).toBe("error");
      },
    );

    it("reports an unknown operator as an error", async () => {
      const r = await e.call("tla_evaluate", { expression: "NoSuchOp + 1" });
      expect(r.data.status).toBe("error");
      expect(r.data.error).toContain("Unknown operator");
    });
  });
  describe("pcal_translate", () => {
    it("translates in place, and the result parses and model-checks", async () => {
      const file = f("PcalCounter.tla");
      const r = await e.call("pcal_translate", { tla_file: file });
      expect(r.data).toMatchObject({
        status: "success",
        success: true,
        translated_file: file,
      });

      const text = e.read(file);
      expect(text).toContain("BEGIN TRANSLATION");
      expect(text).toContain("END TRANSLATION");

      const parsed = await e.call("tla_parse", { tla_file: file });
      expect(parsed.data.valid).toBe(true);

      // pcal.trans also writes PcalCounter.cfg next to the spec.
      const checked = await e.call("tlc_check", {
        tla_file: file,
        output_file: out(),
      });
      expect(checked.data.status).toBe("success");
    });

    it("can be run again without duplicating the translation", async () => {
      const file = f("PcalCounter.tla");
      const r = await e.call("pcal_translate", { tla_file: file });
      expect(r.data.status).toBe("success");
      expect(e.read(file).match(/BEGIN TRANSLATION/g)).toHaveLength(1);
    });

    it("does not write a cfg with no_cfg", async () => {
      writeFileSync(
        f("PcalNoCfg.tla"),
        e.read(f("PcalCounter.tla")).replaceAll("PcalCounter", "PcalNoCfg"),
      );
      const r = await e.call("pcal_translate", {
        tla_file: f("PcalNoCfg.tla"),
        no_cfg: true,
      });
      expect(r.data.status).toBe("success");
      expect(existsSync(f("PcalNoCfg.cfg"))).toBe(false);
    });

    it("reports an error when there is no algorithm", async () => {
      const r = await e.call("pcal_translate", { tla_file: f("Counter.tla") });
      expect(r.data.status).toBe("error");
      expect(r.data.errors.join(" ")).toContain("--algorithm not found");
    });
  });

  describe("tlc_generate_trace_spec", () => {
    it("writes a trace spec that SANY accepts", async () => {
      const r = await e.call("tlc_generate_trace_spec", {
        tla_file: f("Counter.tla"),
        cfg_file: f("CounterInvariantViolation.cfg"),
      });
      expect(r.data.status).toBe("success");
      expect(existsSync(r.data.spec_te_tla)).toBe(true);
      expect(existsSync(r.data.spec_te_cfg)).toBe(true);

      const parsed = await e.call("tla_parse", {
        tla_file: r.data.spec_te_tla,
      });
      expect(parsed.data.valid).toBe(true);
    });
  });

  describe("tla_state_graph", () => {
    let dot: string;
    let tlcOutput: string;
    const cfg = () => f("CounterInvariantViolation.cfg");

    beforeAll(async () => {
      dot = f("graph");
      tlcOutput = out();
      const r = await e.call("tlc_check", {
        tla_file: f("Counter.tla"),
        cfg_file: cfg(),
        generate_states: true,
        dump_path: dot,
        output_file: tlcOutput,
      });
      expect(r.data.status).toBe("violation");
    });

    it("returns the raw DOT text", async () => {
      const r = await e.call("tla_state_graph", {
        dot_file: `${dot}.dot`,
        format: "dot",
      });
      expect(r.text).toContain("digraph");
    });

    it("returns an adjacency list", async () => {
      const r = await e.call("tla_state_graph", {
        dot_file: `${dot}.dot`,
        format: "structured",
      });
      expect(r.data).toMatchObject({ node_count: 4, edge_count: 3 });
      expect(r.data.nodes.map((x: Json) => x.vars.x).sort()).toEqual([
        0, 1, 2, 3,
      ]);
    });

    it("writes the full graph with the violation and a happy path", async () => {
      const file = f("graph.json");
      const r = await e.call("tla_state_graph", {
        dot_file: `${dot}.dot`,
        cfg_file: cfg(),
        tlc_output_file: tlcOutput,
        format: "json",
        output_file: file,
      });
      expect(r.data).toMatchObject({
        partial: false,
        state_count: 4,
        transition_count: 3,
        invariants: ["Small"],
        violation_count: 1,
      });

      const graph = JSON.parse(e.read(file));
      expect(graph.violations[0]).toMatchObject({
        type: "invariant",
        invariant: "Small",
      });
      expect(graph.violations[0].trace).toHaveLength(4);
      expect(graph.happyPaths.length).toBeGreaterThan(0);
    });

    it("builds a partial graph from TLC output alone", async () => {
      const r = await e.call("tla_state_graph", {
        traces_only: true,
        tlc_output_file: tlcOutput,
        format: "json",
        output_file: f("traces.json"),
      });
      expect(r.data).toMatchObject({
        partial: true,
        state_count: 4,
        violation_count: 1,
      });
    });

    it("requires output_file for json and rejects it for other formats", async () => {
      const noFile = await e.call("tla_state_graph", {
        dot_file: `${dot}.dot`,
        format: "json",
      });
      expect(noFile.isError).toBe(true);

      const wrongFormat = await e.call("tla_state_graph", {
        dot_file: `${dot}.dot`,
        format: "dot",
        output_file: f("nope.json"),
      });
      expect(wrongFormat.isError).toBe(true);
    });
  });

  describe("tla_tex", () => {
    const hasPdflatex = (() => {
      try {
        execFileSync("pdflatex", ["--version"], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    })();

    it.skipIf(!hasPdflatex)("typesets a spec to PDF", async () => {
      const r = await e.call("tla_tex", { tla_file: f("Counter.tla") });
      expect(r.data.status).toBe("success");
      expect(existsSync(r.data.output_file)).toBe(true);
    });

    it.skipIf(hasPdflatex)("explains that LaTeX is missing", async () => {
      const r = await e.call("tla_tex", { tla_file: f("Counter.tla") });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("pdflatex not found");
    });
  });
});
