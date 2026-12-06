/**
 * Shared harness for end-to-end tests that run the real tla2tools.jar.
 *
 * These tests skip when no jar is available (see `jarAvailable`), so `npm test`
 * still passes on a machine without Java. CI installs Java and the pinned jar.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createServer } from "../server.js";

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURES = resolve(here, "../../test/fixtures");

function defaultJar(): string {
  return join(homedir(), ".tlaplus-mcp", "lib", "tla2tools-1.7.4.jar");
}

function javaAvailable(): boolean {
  try {
    execFileSync("java", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** True when both a JVM and a jar (TLC_JAR_PATH or the default location) exist. */
export const jarAvailable: boolean =
  javaAvailable() && existsSync(process.env.TLC_JAR_PATH ?? defaultJar());

// Tool payloads are asserted field by field in the tests; leave them untyped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

export interface E2E {
  /** Temporary directory that is the sole allowed root. */
  dir: string;
  /** Copy fixtures into `dir` and return the absolute path of the first one. */
  stage(...fixtures: string[]): string;
  /** Call a tool and return its parsed JSON payload plus the isError flag. */
  call(
    name: string,
    args: Record<string, unknown>,
    opts?: { signal?: AbortSignal },
  ): Promise<{ isError: boolean; data: Json; text: string }>;
  read(file: string): string;
  close(): Promise<void>;
}

export async function startE2E(): Promise<E2E> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "tlaplus-mcp-e2e-")));
  const previousRoots = process.env.TLAPLUS_MCP_ROOTS;
  process.env.TLAPLUS_MCP_ROOTS = dir;

  const server = createServer();
  const client = new Client({ name: "e2e", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientTransport),
    server.connect(serverTransport),
  ]);

  return {
    dir,
    stage(...fixtures) {
      for (const f of fixtures) copyFileSync(join(FIXTURES, f), join(dir, f));
      return join(dir, fixtures[0]);
    },
    async call(name, args, opts) {
      const result = await client.callTool(
        { name, arguments: args },
        undefined,
        opts,
      );
      const text = (result.content as Array<{ text: string }>)[0].text;
      let data: Json;
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
      return { isError: result.isError === true, data, text };
    },
    read: (file) => readFileSync(file, "utf-8"),
    async close() {
      await client.close();
      await server.close();
      if (previousRoots === undefined) delete process.env.TLAPLUS_MCP_ROOTS;
      else process.env.TLAPLUS_MCP_ROOTS = previousRoots;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
