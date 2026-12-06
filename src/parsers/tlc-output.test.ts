import { describe, it, expect } from "vitest";
import {
  parseTlcOutput,
  parseTlcViolationTraces,
  parseTlcMessages,
  extractMessageBody,
  buildGraphFromTraces,
  dedupeViolations,
  type TlcViolation,
} from "./tlc-output.js";

describe("parseTlcOutput", () => {
  // Real TLC 2.19 `-simulate -tool` output: no 2199 statistics message, and the
  // progress line (code 2209, not 2200) reports "-1 distinct states found".
  it("reads state counts from the progress message in simulation mode", () => {
    const output = [
      "@!@!@STARTMSG 2209:0 @!@!@",
      "Progress(-1) at 2026-12-06 15:58:32: 101 states generated, -1 distinct states found, -1 states left on queue.",
      "@!@!@ENDMSG 2209 @!@!@",
      "@!@!@STARTMSG 2186:0 @!@!@",
      "Finished in 181ms at (2026-12-06 15:58:32)",
      "@!@!@ENDMSG 2186 @!@!@",
    ].join("\n");

    const result = parseTlcOutput(output);
    expect(result.statesFound).toBe(101);
    expect(result.statesDistinct).toBeUndefined();
  });

  it("prefers the final statistics over earlier progress messages", () => {
    const output = [
      "@!@!@STARTMSG 2200:0 @!@!@",
      "Progress(3) at 2024-01-15 10:00:03: 20 states generated, 10 distinct states found, 5 states left on queue.",
      "@!@!@ENDMSG 2200 @!@!@",
      "@!@!@STARTMSG 2199:0 @!@!@",
      "42 states generated, 30 distinct states found, 0 states left on queue.",
      "@!@!@ENDMSG 2199 @!@!@",
      "@!@!@STARTMSG 2200:0 @!@!@",
      "Progress(4) at 2024-01-15 10:00:04: 50 states generated, 40 distinct states found, 0 states left on queue.",
      "@!@!@ENDMSG 2200 @!@!@",
    ].join("\n");

    const result = parseTlcOutput(output);
    expect(result.statesFound).toBe(42);
    expect(result.statesDistinct).toBe(30);
  });

  it("parses successful run with state counts", () => {
    const output = `TLC2 Version 2.18
Starting... (2024-01-15 10:00:00)
Checking temporal properties...
42 states generated, 30 distinct states found, 0 states left on queue.
Finished in 01min 02s at (2024-01-15 10:01:02)`;

    const result = parseTlcOutput(output);
    expect(result.success).toBe(true);
    expect(result.statesFound).toBe(42);
    expect(result.statesDistinct).toBe(30);
    expect(result.violations).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });

  it("detects invariant violation", () => {
    const output = `Error: Invariant NoDoubleBooking is violated.
State 1: <Init>
/\\ x = 1
State 2: <Next>
/\\ x = 2`;

    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("invariant");
    expect(result.violations[0].name).toBe("NoDoubleBooking");
  });

  it("detects deadlock", () => {
    const output = `Error: Deadlock reached.
State 1: <Init>
/\\ x = 1`;

    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("deadlock");
    // Deadlock should NOT also appear as a general error
    expect(result.errors).toHaveLength(0);
  });

  it("detects temporal property violation", () => {
    const output = `Error: Temporal properties were violated.
Error: Liveness is violated`;

    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("temporal");
    expect(result.violations[0].name).toBe("Liveness");
  });

  it("parses coverage data", () => {
    const output = `<Init line 5, col 1 to line 5, col 4 of module M>: 1:1
<Up line 6, col 1 to line 6, col 2 of module M>: 3:9`;

    const result = parseTlcOutput(output);
    expect(result.coverage.map((c) => [c.action, c.count])).toEqual([
      ["Init", 1],
      ["Up", 9],
    ]);
  });

  it("parses errors", () => {
    const output = `Error: TLC attempted to evaluate an expression of form CHOOSE.`;
    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("CHOOSE");
  });

  it("handles empty output", () => {
    const result = parseTlcOutput("");
    expect(result.success).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });
});

describe("parseTlcOutput (tool mode)", () => {
  it("parses invariant violation with full metadata", () => {
    const output = [
      "@!@!@STARTMSG 2185:0 @!@!@",
      "2024-01-15 10:00:00",
      "@!@!@ENDMSG 2185 @!@!@",
      "@!@!@STARTMSG 2110:1 @!@!@",
      "Invariant NoOverlap is violated.",
      "@!@!@ENDMSG 2110 @!@!@",
      "@!@!@STARTMSG 2121:1 @!@!@",
      "The behavior up to this point is:",
      "@!@!@ENDMSG 2121 @!@!@",
      "@!@!@STARTMSG 2216:4 @!@!@",
      "1: /\\ x = 0",
      "@!@!@ENDMSG 2216 @!@!@",
      "@!@!@STARTMSG 2217:4 @!@!@",
      "2: <Next line 10, col 1 of module Spec>",
      "/\\ x = 1",
      "@!@!@ENDMSG 2217 @!@!@",
      "@!@!@STARTMSG 2199:0 @!@!@",
      "100 states generated, 50 distinct states found, 0 states left on queue.",
      "@!@!@ENDMSG 2199 @!@!@",
      "@!@!@STARTMSG 2186:0 @!@!@",
      "Finished in 00min 05s at (2024-01-15 10:00:05)",
      "@!@!@ENDMSG 2186 @!@!@",
    ].join("\n");

    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("invariant");
    expect(result.violations[0].name).toBe("NoOverlap");
    expect(result.statesFound).toBe(100);
    expect(result.statesDistinct).toBe(50);
    expect(result.startTime).toBe("2024-01-15 10:00:00");
    expect(result.duration).toBe("00min 05s");
    expect(result.endTime).toBe("2024-01-15 10:00:05");
  });

  it("detects deadlock", () => {
    const output = [
      "@!@!@STARTMSG 2114:1 @!@!@",
      "Deadlock reached.",
      "@!@!@ENDMSG 2114 @!@!@",
    ].join("\n");

    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("deadlock");
  });

  it("detects temporal violation with property name", () => {
    const output = [
      "@!@!@STARTMSG 2116:1 @!@!@",
      "Temporal properties were violated.",
      "@!@!@ENDMSG 2116 @!@!@",
      "@!@!@STARTMSG 2404:1 @!@!@",
      "Liveness is violated.",
      "@!@!@ENDMSG 2404 @!@!@",
    ].join("\n");

    const result = parseTlcOutput(output);
    expect(result.success).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("temporal");
    expect(result.violations[0].name).toBe("Liveness");
    expect(result.violations[0].summary).toBe("Liveness violated");
  });

  it("parses successful run (no violations)", () => {
    const output = [
      "@!@!@STARTMSG 2185:0 @!@!@",
      "2024-01-15 10:00:00",
      "@!@!@ENDMSG 2185 @!@!@",
      "@!@!@STARTMSG 2199:0 @!@!@",
      "42 states generated, 30 distinct states found, 0 states left on queue.",
      "@!@!@ENDMSG 2199 @!@!@",
      "@!@!@STARTMSG 2186:0 @!@!@",
      "Finished in 01min 02s at (2024-01-15 10:01:02)",
      "@!@!@ENDMSG 2186 @!@!@",
    ].join("\n");

    const result = parseTlcOutput(output);
    expect(result.success).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
    expect(result.statesFound).toBe(42);
    expect(result.statesDistinct).toBe(30);
  });

  const msg = (code: number, body: string) =>
    `@!@!@STARTMSG ${code}:0 @!@!@\n${body}\n@!@!@ENDMSG ${code} @!@!@`;

  // Trimmed from real TLC v1.7.4 -coverage output.
  const report = [
    msg(2201, "The coverage statistics at 2026-12-05 23:49:35"),
    msg(2773, "<Init line 5, col 1 to line 5, col 4 of module M>: 1:1"),
    msg(2221, "  line 5, col 9 to line 5, col 22 of module M: 1"),
    msg(2772, "<Up line 6, col 1 to line 6, col 2 of module M>: 3:9"),
    msg(2221, "  |line 6, col 7 to line 6, col 7 of module M: 12"),
    msg(2772, "<Never line 7, col 1 to line 7, col 5 of module M>: 0:0"),
    msg(2772, "<Set line 8, col 1 to line 8, col 6 of module M>: 8:8"),
    msg(
      2772,
      "<Next line 9, col 1 to line 9, col 4 of module M (9 53 9 82)>: 0:3",
    ),
    msg(2774, "<Inv line 11, col 1 to line 11, col 3 of module M>"),
    msg(2202, "End of statistics."),
  ].join("\n");

  it("parses coverage data", () => {
    const { coverage } = parseTlcOutput(report);
    expect(
      coverage.map((c) => [c.action, c.kind, c.distinct_states, c.count]),
    ).toEqual([
      ["Init", "init", 1, 1],
      ["Up", "action", 3, 9],
      ["Never", "action", 0, 0],
      ["Set", "action", 8, 8],
      ["Next", "action", 0, 3],
    ]);
    expect(coverage[0]).toMatchObject({ module: "M", line: 5, column: 1 });
    // An unnamed disjunct is located at the disjunct, not at Next.
    expect(coverage[4]).toMatchObject({ line: 9, column: 53 });
  });

  it("keeps only the last of repeated coverage reports (synthesised)", () => {
    const earlier = report.replace(">: 3:9", ">: 1:2");
    const { coverage } = parseTlcOutput(`${earlier}\n${report}`);
    expect(coverage).toHaveLength(5);
    expect(coverage[1].count).toBe(9);
  });
});

describe("parseTlcViolationTraces", () => {
  it("extracts violation trace and matches to graph states", () => {
    const output = `Error: Invariant TypeOK is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1
/\\ y = 2

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 3
/\\ y = 4
`;

    const graphStates = {
      a: { vars: { x: 1, y: 2 } },
      b: { vars: { x: 3, y: 4 } },
      c: { vars: { x: 5, y: 6 } },
    };

    const traces = parseTlcViolationTraces(output, graphStates);
    expect(traces).toHaveLength(1);
    expect(traces[0].type).toBe("invariant");
    expect(traces[0].invariant).toBe("TypeOK");
    expect(traces[0].trace).toHaveLength(2);
    expect(traces[0].trace[0].stateId).toBe("a");
    expect(traces[0].trace[1].stateId).toBe("b");
  });

  it("handles back-to-state for lasso traces", () => {
    const output = `Error: Temporal properties were violated.
Error: Liveness is violated
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 2

Back to state 1
`;

    const graphStates = {
      s1: { vars: { x: 1 } },
      s2: { vars: { x: 2 } },
    };

    const traces = parseTlcViolationTraces(output, graphStates);
    expect(traces).toHaveLength(1);
    expect(traces[0].type).toBe("temporal");
    expect(traces[0].trace).toHaveLength(3); // 2 states + back-to
    expect(traces[0].trace[2].stateId).toBe("s1"); // back to state 1 -> matches s1
    expect(traces[0].trace[2].action).toBe("Back to state");
  });

  it("returns empty array for no violations", () => {
    const output = "Model checking completed. No error has been found.";
    const traces = parseTlcViolationTraces(output, {});
    expect(traces).toHaveLength(0);
  });
});

describe("parseTlcViolationTraces (tool mode)", () => {
  it("extracts violation trace with graph state matching", () => {
    const output = [
      "@!@!@STARTMSG 2110:1 @!@!@",
      "Invariant TypeOK is violated.",
      "@!@!@ENDMSG 2110 @!@!@",
      "@!@!@STARTMSG 2121:1 @!@!@",
      "The behavior up to this point is:",
      "@!@!@ENDMSG 2121 @!@!@",
      "@!@!@STARTMSG 2216:4 @!@!@",
      "/\\ x = 1",
      "/\\ y = 2",
      "@!@!@ENDMSG 2216 @!@!@",
      "@!@!@STARTMSG 2217:4 @!@!@",
      "2: <Next line 10, col 1 of module Spec>",
      "/\\ x = 3",
      "/\\ y = 4",
      "@!@!@ENDMSG 2217 @!@!@",
    ].join("\n");

    const graphStates = {
      a: { vars: { x: 1, y: 2 } },
      b: { vars: { x: 3, y: 4 } },
      c: { vars: { x: 5, y: 6 } },
    };

    const traces = parseTlcViolationTraces(output, graphStates);
    expect(traces).toHaveLength(1);
    expect(traces[0].type).toBe("invariant");
    expect(traces[0].invariant).toBe("TypeOK");
    expect(traces[0].trace).toHaveLength(2);
    expect(traces[0].trace[0].stateId).toBe("a");
    expect(traces[0].trace[1].stateId).toBe("b");
    expect(traces[0].trace[1].action).toBe("Next");
  });

  it("handles lasso trace (back-to-state)", () => {
    const output = [
      "@!@!@STARTMSG 2116:1 @!@!@",
      "Temporal properties were violated.",
      "@!@!@ENDMSG 2116 @!@!@",
      "@!@!@STARTMSG 2404:1 @!@!@",
      "Liveness is violated.",
      "@!@!@ENDMSG 2404 @!@!@",
      "@!@!@STARTMSG 2121:1 @!@!@",
      "The behavior up to this point is:",
      "@!@!@ENDMSG 2121 @!@!@",
      "@!@!@STARTMSG 2216:4 @!@!@",
      "/\\ x = 1",
      "@!@!@ENDMSG 2216 @!@!@",
      "@!@!@STARTMSG 2217:4 @!@!@",
      "2: <Next line 10, col 1 of module Spec>",
      "/\\ x = 2",
      "@!@!@ENDMSG 2217 @!@!@",
      "@!@!@STARTMSG 2122:4 @!@!@",
      "Back to state 1",
      "@!@!@ENDMSG 2122 @!@!@",
    ].join("\n");

    const graphStates = {
      s1: { vars: { x: 1 } },
      s2: { vars: { x: 2 } },
    };

    const traces = parseTlcViolationTraces(output, graphStates);
    expect(traces).toHaveLength(1);
    expect(traces[0].type).toBe("temporal");
    expect(traces[0].property).toBe("Liveness");
    expect(traces[0].trace).toHaveLength(3); // 2 states + back-to
    expect(traces[0].trace[0].stateId).toBe("s1");
    expect(traces[0].trace[1].stateId).toBe("s2");
    expect(traces[0].trace[2].stateId).toBe("s1"); // back to state 1
    expect(traces[0].trace[2].action).toBe("Back to state");
  });

  it("returns empty for no violations in tool mode", () => {
    const output = [
      "@!@!@STARTMSG 2185:0 @!@!@",
      "2024-01-15 10:00:00",
      "@!@!@ENDMSG 2185 @!@!@",
      "@!@!@STARTMSG 2199:0 @!@!@",
      "10 states generated, 5 distinct states found, 0 states left on queue.",
      "@!@!@ENDMSG 2199 @!@!@",
    ].join("\n");

    const traces = parseTlcViolationTraces(output, {});
    expect(traces).toHaveLength(0);
  });
});

describe("parseTlcMessages", () => {
  it("returns null for non-tool-mode output", () => {
    expect(parseTlcMessages("TLC2 Version 2.18\nFinished")).toBeNull();
  });

  it("parses tool-mode messages into structured array", () => {
    const output = [
      "@!@!@STARTMSG 2186:0 @!@!@",
      "42",
      "@!@!@ENDMSG 2186 @!@!@",
      "@!@!@STARTMSG 2199:0 @!@!@",
      "10 states generated",
      "@!@!@ENDMSG 2199 @!@!@",
    ].join("\n");
    const msgs = parseTlcMessages(output);
    expect(msgs).toHaveLength(2);
    expect(msgs![0]).toEqual({ code: 2186, severity: 0, body: "42" });
    expect(msgs![1]).toEqual({
      code: 2199,
      severity: 0,
      body: "10 states generated",
    });
  });

  it("captures multi-line message bodies", () => {
    const output = [
      "@!@!@STARTMSG 2186:0 @!@!@",
      "<<1, 2,",
      "  3>>",
      "@!@!@ENDMSG 2186 @!@!@",
    ].join("\n");
    const msgs = parseTlcMessages(output);
    expect(msgs![0].body).toBe("<<1, 2,\n  3>>");
  });
});

describe("extractMessageBody", () => {
  const toolOutput = [
    "@!@!@STARTMSG 2186:0 @!@!@",
    "  hello world  ",
    "@!@!@ENDMSG 2186 @!@!@",
    "@!@!@STARTMSG 2199:0 @!@!@",
    "10 states",
    "@!@!@ENDMSG 2199 @!@!@",
  ].join("\n");

  it("returns trimmed body for matching code", () => {
    expect(extractMessageBody(toolOutput, 2186)).toBe("hello world");
  });

  it("returns null for non-matching code", () => {
    expect(extractMessageBody(toolOutput, 9999)).toBeNull();
  });

  it("returns null for non-tool-mode output", () => {
    expect(extractMessageBody("plain text output", 2186)).toBeNull();
  });
});

describe("buildGraphFromTraces", () => {
  it("builds graph from single invariant violation trace (legacy)", () => {
    const output = `Error: Invariant TypeOK is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1
/\\ y = 2

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 3
/\\ y = 4
`;

    const graph = buildGraphFromTraces(output);
    expect(Object.keys(graph.states)).toHaveLength(2);
    expect(graph.states["t1"].vars).toEqual({ x: 1, y: 2 });
    expect(graph.states["t2"].vars).toEqual({ x: 3, y: 4 });
    expect(graph.initialStateId).toBe("t1");
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toEqual({
      source: "t1",
      target: "t2",
      action: "Next",
    });
    expect(graph.violations).toHaveLength(1);
    expect(graph.violations[0].type).toBe("invariant");
    expect(graph.violations[0].invariant).toBe("TypeOK");
    expect(graph.violations[0].trace[0].stateId).toBe("t1");
    expect(graph.violations[0].trace[1].stateId).toBe("t2");
  });

  it("builds graph from temporal violation with lasso (legacy)", () => {
    const output = `Error: Temporal properties were violated.
Error: Liveness is violated
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 2

Back to state 1
`;

    const graph = buildGraphFromTraces(output);
    expect(Object.keys(graph.states)).toHaveLength(2);
    expect(graph.edges).toHaveLength(2); // t1->t2 and t2->t1 (loop)
    expect(graph.edges).toContainEqual({
      source: "t1",
      target: "t2",
      action: "Next",
    });
    expect(graph.edges).toContainEqual({
      source: "t2",
      target: "t1",
      action: "Back",
    });
    expect(graph.violations[0].type).toBe("temporal");
    expect(graph.violations[0].property).toBe("Liveness");
    expect(graph.violations[0].trace).toHaveLength(3); // 2 states + back-to
    expect(graph.violations[0].trace[2].action).toBe("Back to state");
  });

  it("deduplicates states across multiple traces", () => {
    const output = `Error: Invariant InvA is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <StepA line 10, col 1 of module Spec>
/\\ x = 2

Error: Invariant InvB is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <StepB line 15, col 1 of module Spec>
/\\ x = 3
`;

    const graph = buildGraphFromTraces(output);
    // State x=1 is shared, so 3 unique states total
    expect(Object.keys(graph.states)).toHaveLength(3);
    expect(graph.initialStateId).toBe("t1");
    expect(graph.edges).toHaveLength(2);
    expect(graph.violations).toHaveLength(2);
    // Both traces reference the same initial state
    expect(graph.violations[0].trace[0].stateId).toBe("t1");
    expect(graph.violations[1].trace[0].stateId).toBe("t1");
  });

  it("deduplicates edges across traces", () => {
    const output = `Error: Invariant InvA is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 2

Error: Invariant InvB is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 2
`;

    const graph = buildGraphFromTraces(output);
    expect(Object.keys(graph.states)).toHaveLength(2);
    expect(graph.edges).toHaveLength(1); // same edge only once
  });

  it("builds graph from tool-mode output", () => {
    const output = [
      "@!@!@STARTMSG 2110:1 @!@!@",
      "Invariant TypeOK is violated.",
      "@!@!@ENDMSG 2110 @!@!@",
      "@!@!@STARTMSG 2121:1 @!@!@",
      "The behavior up to this point is:",
      "@!@!@ENDMSG 2121 @!@!@",
      "@!@!@STARTMSG 2216:4 @!@!@",
      "/\\ x = 1",
      "@!@!@ENDMSG 2216 @!@!@",
      "@!@!@STARTMSG 2217:4 @!@!@",
      "2: <Next line 10, col 1 of module Spec>",
      "/\\ x = 2",
      "@!@!@ENDMSG 2217 @!@!@",
    ].join("\n");

    const graph = buildGraphFromTraces(output);
    expect(Object.keys(graph.states)).toHaveLength(2);
    expect(graph.states["t1"].vars).toEqual({ x: 1 });
    expect(graph.states["t2"].vars).toEqual({ x: 2 });
    expect(graph.edges).toHaveLength(1);
    expect(graph.violations).toHaveLength(1);
    expect(graph.violations[0].trace[0].stateId).toBe("t1");
    expect(graph.violations[0].trace[1].stateId).toBe("t2");
  });

  it("returns empty graph for output with no violations", () => {
    const output = "Model checking completed. No error has been found.";
    const graph = buildGraphFromTraces(output);
    expect(Object.keys(graph.states)).toHaveLength(0);
    expect(graph.edges).toHaveLength(0);
    expect(graph.violations).toHaveLength(0);
  });

  it("legacy parser handles blank lines within a state's variable values", () => {
    // TLC can emit blank lines inside multi-line values (e.g., large function
    // displays). The legacy parser must not treat these as state boundaries.
    const output = [
      "Error: Invariant TypeOK is violated.",
      "State 1: <Init line 5, col 1 of module Spec>",
      "/\\ x = 1",
      "/\\ f = ( 0 :> 0 @@",
      "",
      "  1 :> 1 @@",
      "",
      "  2 :> 2 )",
      "/\\ y = TRUE",
      "",
      "State 2: <Next line 10, col 1 of module Spec>",
      "/\\ x = 2",
      "/\\ f = ( 0 :> 0 @@",
      "  1 :> 1 @@",
      "  2 :> 2 )",
      "/\\ y = FALSE",
      "",
    ].join("\n");

    const graph = buildGraphFromTraces(output);
    // Both states should be parsed (the blank lines within state 1 must not
    // truncate it)
    expect(Object.keys(graph.states)).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
    expect(graph.violations).toHaveLength(1);
    expect(graph.violations[0].type).toBe("invariant");
    expect(graph.violations[0].trace).toHaveLength(2);
    // State 1's label should contain the blank lines within the value
    expect(graph.states["t1"].label).toContain("1 :> 1");
    expect(graph.states["t1"].label).toContain("2 :> 2");
    // State 2 should also be fully parsed
    expect(graph.states["t2"].vars).toHaveProperty("y");
  });
});

describe("dedupeViolations", () => {
  it("keeps the violation with the fewest trace states per property name", () => {
    const violations: TlcViolation[] = [
      {
        type: "invariant",
        name: "TypeOK",
        summary: "TypeOK violated (long)",
        traceLength: 5,
      },
      {
        type: "invariant",
        name: "TypeOK",
        summary: "TypeOK violated (short)",
        traceLength: 2,
      },
      {
        type: "invariant",
        name: "TypeOK",
        summary: "TypeOK violated (medium)",
        traceLength: 3,
      },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(1);
    expect(result[0].traceLength).toBe(2);
    expect(result[0].summary).toBe("TypeOK violated (short)");
  });

  it("does not dedup deadlocks against each other", () => {
    const violations: TlcViolation[] = [
      { type: "deadlock", summary: "Deadlock at A", traceLength: 2 },
      { type: "deadlock", summary: "Deadlock at B", traceLength: 4 },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(2);
  });

  it("keeps distinct property names independently", () => {
    const violations: TlcViolation[] = [
      {
        type: "invariant",
        name: "Inv1",
        summary: "Inv1 violated",
        traceLength: 5,
      },
      {
        type: "invariant",
        name: "Inv1",
        summary: "Inv1 violated again",
        traceLength: 3,
      },
      {
        type: "temporal",
        name: "Liveness",
        summary: "Liveness violated",
        traceLength: 7,
      },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(2);
    const inv1 = result.find((v) => v.name === "Inv1");
    expect(inv1?.traceLength).toBe(3);
    const liveness = result.find((v) => v.name === "Liveness");
    expect(liveness?.traceLength).toBe(7);
  });

  it("treats invariant and temporal with the same name as distinct", () => {
    const violations: TlcViolation[] = [
      {
        type: "invariant",
        name: "P",
        summary: "Invariant P violated",
        traceLength: 4,
      },
      {
        type: "temporal",
        name: "P",
        summary: "Temporal P violated",
        traceLength: 2,
      },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(2);
  });

  it("keeps unnamed non-deadlock violations individually", () => {
    const violations: TlcViolation[] = [
      { type: "invariant", summary: "Assertion failure A", traceLength: 3 },
      { type: "invariant", summary: "Assertion failure B", traceLength: 5 },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(2);
  });

  it("preserves order of first occurrence across groups", () => {
    const violations: TlcViolation[] = [
      {
        type: "invariant",
        name: "Inv2",
        summary: "Inv2 v1",
        traceLength: 4,
      },
      {
        type: "invariant",
        name: "Inv1",
        summary: "Inv1 v1",
        traceLength: 5,
      },
      {
        type: "invariant",
        name: "Inv2",
        summary: "Inv2 v2",
        traceLength: 2,
      },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(2);
    expect(result[0].name).toBe("Inv2");
    expect(result[0].traceLength).toBe(2);
    expect(result[1].name).toBe("Inv1");
  });

  it("falls back to keeping the entry without traceLength last", () => {
    const violations: TlcViolation[] = [
      { type: "invariant", name: "X", summary: "X v1" },
      {
        type: "invariant",
        name: "X",
        summary: "X v2",
        traceLength: 3,
      },
    ];
    const result = dedupeViolations(violations);
    expect(result).toHaveLength(1);
    expect(result[0].traceLength).toBe(3);
  });

  it("integration: parseTlcOutput dedupes duplicate invariant violations", () => {
    // Simulate -continue output with two violations of the same invariant.
    const output = `Error: Invariant TypeOK is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 1

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 2

State 3: <Next line 10, col 1 of module Spec>
/\\ x = 3

State 4: <Next line 10, col 1 of module Spec>
/\\ x = 4

Error: Invariant TypeOK is violated.
State 1: <Init line 5, col 1 of module Spec>
/\\ x = 0

State 2: <Next line 10, col 1 of module Spec>
/\\ x = 99
`;
    const result = parseTlcOutput(output);
    // Two raw violations collapse to the shorter trace (2 states).
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].name).toBe("TypeOK");
    expect(result.violations[0].traceLength).toBe(2);
  });
});
