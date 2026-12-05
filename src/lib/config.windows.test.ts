import { describe, it, expect, afterEach, vi } from "vitest";
import { loadConfig } from "./config.js";

// Stand in for Windows, where ":" is part of a drive path.
vi.mock("node:path", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:path")>()),
  delimiter: ";",
}));

describe("loadConfig with the Windows path delimiter", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("keeps drive letters intact when splitting TLAPLUS_MCP_ROOTS", () => {
    process.env.TLAPLUS_MCP_ROOTS = "C:\\specs;D:\\more;";
    expect(loadConfig().roots).toEqual(["C:\\specs", "D:\\more"]);
  });
});
