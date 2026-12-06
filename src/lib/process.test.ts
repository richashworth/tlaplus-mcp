import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { sanitizeExtraArgs } from "./process.js";

vi.mock("node:child_process", () => ({
  spawn: vi.fn(),
}));
vi.mock("./config.js", () => ({
  loadConfig: () => ({
    javaOpts: [],
    timeout: 300,
    workspace: "/tmp",
  }),
}));
vi.mock("./java.js", () => ({
  getJarPath: async () => "/fake/tla2tools.jar",
}));

import { spawn } from "node:child_process";
import { MAX_OUTPUT_BYTES, runJava } from "./process.js";

describe("runJava timeout", () => {
  it("sets timedOut=true and kills process when timeout expires", async () => {
    vi.useFakeTimers();

    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const childProcess = new EventEmitter() as any;
    childProcess.stdout = stdout;
    childProcess.stderr = stderr;
    childProcess.kill = vi.fn(() => {
      // Simulate process closing after SIGKILL
      stdout.end();
      stderr.end();
      process.nextTick(() => childProcess.emit("close", null));
    });

    vi.mocked(spawn).mockReturnValue(childProcess);

    const resultPromise = runJava({
      className: "tlc2.TLC",
      args: ["-modelcheck", "Spec.tla"],
      timeout: 10,
    });

    // Advance past the timeout (10s = 10000ms)
    await vi.advanceTimersByTimeAsync(10_000);

    const result = await resultPromise;

    expect(result.timedOut).toBe(true);
    expect(childProcess.kill).toHaveBeenCalledWith("SIGKILL");

    vi.useRealTimers();
  });
});

/** A fake java process whose kill() closes its streams like the real one. */
function fakeChild() {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = new EventEmitter() as any;
  child.stdout = stdout;
  child.stderr = stderr;
  child.kill = vi.fn(() => {
    stdout.end();
    stderr.end();
    process.nextTick(() => child.emit("close", null));
  });
  child.finish = (code = 0) => {
    stdout.end();
    stderr.end();
    process.nextTick(() => child.emit("close", code));
  };
  vi.mocked(spawn).mockReturnValue(child);
  return child;
}

const tick = () => new Promise((r) => setImmediate(r));

describe("runJava cancellation", () => {
  it("does not start a process when the signal is already aborted", async () => {
    vi.mocked(spawn).mockClear();
    const ac = new AbortController();
    ac.abort();
    await expect(
      runJava({ className: "tlc2.TLC", args: [], signal: ac.signal }),
    ).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("kills the process when the signal aborts while it runs", async () => {
    const child = fakeChild();
    const ac = new AbortController();
    const result = runJava({
      className: "tlc2.TLC",
      args: [],
      signal: ac.signal,
    });
    await tick();
    expect(child.kill).not.toHaveBeenCalled();
    ac.abort();
    await result;
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });
});

describe("runJava output limit", () => {
  it("returns output that is under the limit", async () => {
    const child = fakeChild();
    const result = runJava({ className: "tlc2.TLC", args: [] });
    await tick();
    child.stdout.write("hello");
    child.stderr.write("warn");
    child.finish(0);
    expect(await result).toMatchObject({
      stdout: "hello",
      stderr: "warn",
      exitCode: 0,
    });
  });

  it("kills the process and rejects when output exceeds the limit", async () => {
    const child = fakeChild();
    const result = runJava({ className: "tlc2.TLC", args: [] });
    const rejected = expect(result).rejects.toThrow(/more than 64 MiB/);
    await tick();
    child.stdout.write(Buffer.alloc(MAX_OUTPUT_BYTES / 2 + 1));
    await tick();
    expect(child.kill).not.toHaveBeenCalled();
    // stdout and stderr share the one limit.
    child.stderr.write(Buffer.alloc(MAX_OUTPUT_BYTES / 2 + 1));
    await rejected;
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });
});

describe("sanitizeExtraArgs", () => {
  it("passes allowed flags and values through unchanged", () => {
    const args = [
      "-workers",
      "auto",
      "-depth",
      "50",
      "-seed",
      "-7",
      "-fpmem",
      "0.5",
      "-simulate",
      "num=3",
      "-deadlock",
      "-difftrace",
      "-continue",
      "-coverage",
      "2",
      "-maxSetSize",
      "100",
      "-fp",
      "3",
    ];
    expect(sanitizeExtraArgs(args)).toEqual(args);
  });

  it("returns empty array for empty input", () => {
    expect(sanitizeExtraArgs([])).toEqual([]);
  });

  it.each([
    ["-dump"],
    ["-dumptrace"],
    ["-metadir"],
    ["-userFile"],
    ["-tlafile"],
    ["-config"],
    ["-generateSpecTE"],
    ["-DUMP"],
    ["-dump=dot"],
    ["-workers=4"],
    ["Spec.tla"],
    ["/etc/passwd"],
    ["--"],
  ])("rejects %s", (flag) => {
    expect(() => sanitizeExtraArgs([flag])).toThrow(/not allowed/);
  });

  it.each([
    ["-dump", "use tlc_check with generate_states / dump_path instead"],
    ["-DUMP=dot", "use tlc_check with generate_states / dump_path instead"],
    ["-config", "use the cfg_file parameter instead"],
    ["-generateSpecTE", "use the tlc_generate_trace_spec tool instead"],
    ["-nomonolith", "use tlc_generate_trace_spec with monolith: false instead"],
  ])("points %s to its dedicated parameter", (flag, route) => {
    expect(() => sanitizeExtraArgs([flag])).toThrow(`; ${route}.`);
  });

  it("gives no route for a flag without a dedicated parameter", () => {
    expect(() => sanitizeExtraArgs(["-metadir"])).toThrow(
      /^Flag "-metadir" is not allowed in extra_args\. Allowed:/,
    );
  });

  it("includes the flag name in the error message", () => {
    expect(() => sanitizeExtraArgs(["-dump"])).toThrow('"-dump"');
  });

  it("is case-sensitive", () => {
    expect(() => sanitizeExtraArgs(["-Workers", "4"])).toThrow(/not allowed/);
  });

  it("rejects a missing value", () => {
    expect(() => sanitizeExtraArgs(["-workers"])).toThrow(/needs a value/);
  });

  it("rejects a malformed value", () => {
    expect(() => sanitizeExtraArgs(["-depth", "/tmp/x"])).toThrow(
      /needs a value/,
    );
    expect(() => sanitizeExtraArgs(["-workers", "0"])).toThrow(/needs a value/);
  });

  it("rejects simulate file= output", () => {
    expect(() =>
      sanitizeExtraArgs(["-simulate", "file=/tmp/out,num=1"]),
    ).toThrow(/needs a value/);
  });

  it("does not let a value smuggle a second flag", () => {
    expect(() => sanitizeExtraArgs(["-seed", "1", "-metadir", "/x"])).toThrow(
      /"-metadir"/,
    );
  });
});
