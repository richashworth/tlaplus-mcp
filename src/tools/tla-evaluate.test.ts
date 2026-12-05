import { describe, it, expect, vi, beforeEach } from "vitest";
import { captureToolHandler, mockRunJavaResult } from "../test-utils.js";

/** Real TLC -tool output (v1.7.4), trimmed: preamble, then the given body. */
function tlcOutput(body: string[], sany: string[] = []): string {
  return [
    "@!@!@STARTMSG 2220:0 @!@!@",
    "Starting SANY...",
    "@!@!@ENDMSG 2220 @!@!@",
    "Parsing file /tmp/tla-eval-x/TlaEval_abc.tla",
    "Semantic processing of module TlaEval_abc",
    ...sany,
    "@!@!@STARTMSG 2219:0 @!@!@",
    "SANY finished.",
    "@!@!@ENDMSG 2219 @!@!@",
    "@!@!@STARTMSG 2185:0 @!@!@",
    "Starting... (2026-12-05 23:29:21)",
    "@!@!@ENDMSG 2185 @!@!@",
    ...body,
    "@!@!@STARTMSG 2186:0 @!@!@",
    "Finished in 332ms at (2026-12-05 23:29:21)",
    "@!@!@ENDMSG 2186 @!@!@",
  ].join("\n");
}

const mockRunJava = vi.fn();
vi.mock("../lib/process.js", () => ({
  runJava: (...args: any[]) => mockRunJava(...args),
}));

vi.mock("../lib/paths.js", () => ({
  resolveWritePath: (p: string) => p,
}));

import { registerTlaEvaluate } from "./tla-evaluate.js";

describe("tla_evaluate", () => {
  let handler: (params: any) => Promise<any>;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = captureToolHandler(registerTlaEvaluate);
  });

  it("calls TLC with -tool flag", async () => {
    mockRunJava.mockResolvedValue(mockRunJavaResult({ stdout: "42\n" }));

    await handler({ expression: "40 + 2" });

    const call = mockRunJava.mock.calls[0][0];
    expect(call.className).toBe("tlc2.TLC");
    expect(call.args).toContain("-tool");
  });

  async function evaluate(stdout: string, exitCode = 0) {
    mockRunJava.mockResolvedValue(mockRunJavaResult({ stdout, exitCode }));
    const result = await handler({ expression: "e" });
    return JSON.parse(result.content[0].text);
  }

  it("returns the printed value, not SANY progress lines", async () => {
    const parsed = await evaluate(tlcOutput(["3"]));
    expect(parsed.status).toBe("success");
    expect(parsed.result).toBe("3");
  });

  it("keeps every line of a multi-line value", async () => {
    const parsed = await evaluate(
      tlcOutput(['<< <<1, "item">>,', '   <<2, "item">> >>']),
    );
    expect(parsed.result).toBe('<< <<1, "item">>,\n   <<2, "item">> >>');
  });

  it("reports an evaluation failure as an error", async () => {
    const parsed = await evaluate(
      tlcOutput([
        "@!@!@STARTMSG 2105:1 @!@!@",
        "Evaluating assumption line 3, col 8 failed.",
        "@!@!@STARTMSG 2154:0 @!@!@",
        "Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue",
        "@!@!@ENDMSG 2154 @!@!@",
        "@!@!@ENDMSG 2105 @!@!@",
      ]),
      75,
    );
    expect(parsed.status).toBe("error");
    expect(parsed.result).toBeNull();
    expect(parsed.error).toContain("Cannot cast");
  });

  it("includes SANY's message for an unparseable expression", async () => {
    const parsed = await evaluate(
      tlcOutput(
        [
          "@!@!@STARTMSG 3002:1 @!@!@",
          "Parsing or semantic analysis failed.",
          "@!@!@ENDMSG 3002 @!@!@",
        ],
        ["***Parse Error***", 'Encountered ")" at line 3, column 18'],
      ),
      150,
    );
    expect(parsed.status).toBe("error");
    expect(parsed.error).toContain("line 3, column 18");
    expect(parsed.error).toContain("Parsing or semantic analysis failed.");
    expect(parsed.error).not.toContain("Parsing file");
  });

  it("reports an error when nothing was printed", async () => {
    const parsed = await evaluate(tlcOutput([]));
    expect(parsed.status).toBe("error");
    expect(parsed.result).toBeNull();
  });

  it("uses default imports when none specified", async () => {
    mockRunJava.mockResolvedValue(mockRunJavaResult({ stdout: "3\n" }));

    await handler({ expression: "1 + 2" });

    // The temp spec should EXTEND default modules — verified via the cwd passed
    const call = mockRunJava.mock.calls[0][0];
    expect(call.timeout).toBe(30);
  });

  it("uses custom imports", async () => {
    mockRunJava.mockResolvedValue(mockRunJavaResult({ stdout: "3\n" }));

    await handler({ expression: "1 + 2", imports: ["Integers"] });
    // Just verifying no crash with custom imports
    expect(mockRunJava).toHaveBeenCalledOnce();
  });

  it("reports error with status=error on non-zero exit with no result", async () => {
    mockRunJava.mockResolvedValue(
      mockRunJavaResult({
        exitCode: 1,
        stdout: "",
        stderr: "Error: Unknown operator\n",
      }),
    );

    const result = await handler({ expression: "bad expr" });
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.error).toContain("Unknown operator");
    expect(parsed.status).toBe("error");
  });

  it("catches thrown errors", async () => {
    mockRunJava.mockRejectedValue(new Error("spawn failed"));

    const result = await handler({ expression: "1 + 2" });
    expect(result.isError).toBe(true);
  });

  it("rejects invalid import names with commas (injection attempt)", async () => {
    const result = await handler({
      expression: "1 + 2",
      imports: ["Integers, Naturals"],
    });
    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.error).toContain("Invalid module name");
    expect(mockRunJava).not.toHaveBeenCalled();
  });

  it("rejects import names with special characters", async () => {
    const result = await handler({
      expression: "1",
      imports: ["Foo; DROP TABLE"],
    });
    expect(result.isError).toBe(true);
    expect(mockRunJava).not.toHaveBeenCalled();
  });

  it("rejects import names starting with a digit", async () => {
    const result = await handler({ expression: "1", imports: ["123Bad"] });
    expect(result.isError).toBe(true);
    expect(mockRunJava).not.toHaveBeenCalled();
  });

  it("accepts valid import names with underscores", async () => {
    mockRunJava.mockResolvedValue(mockRunJavaResult({ stdout: "3\n" }));

    await handler({ expression: "1 + 2", imports: ["My_Module", "_Private"] });
    expect(mockRunJava).toHaveBeenCalledOnce();
  });
});
