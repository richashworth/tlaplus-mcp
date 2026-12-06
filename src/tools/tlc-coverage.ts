/**
 * tlc_coverage — Run TLC model checker with action coverage reporting.
 */

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { dirname, basename, join, resolve } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  runJava,
  sanitizeExtraArgs,
  EXTRA_ARGS_DESCRIPTION,
} from "../lib/process.js";
import { parseTlcOutput } from "../parsers/tlc-output.js";
import { absolutePath } from "../lib/schemas.js";
import { assertSafeSpecDir, resolveReadPath } from "../lib/paths.js";
import {
  defaultCfgPath,
  combineOutput,
  deriveStatus,
  formatToolResponse,
  formatToolError,
} from "../lib/tool-helpers.js";

export function registerTlcCoverage(server: McpServer): void {
  server.tool(
    "tlc_coverage",
    "Run TLC model checker with action coverage reporting. Each coverage entry gives the states an action generated (count; 0 means it never fired) and how many were new (distinct_states), helping identify under-explored parts of the spec.",
    {
      tla_file: absolutePath.describe(
        "Absolute path to the .tla specification file",
      ),
      cfg_file: z
        .string()
        .optional()
        .describe(
          "Path to .cfg file (defaults to same basename as tla_file with .cfg extension)",
        ),
      interval_minutes: z
        .number()
        .positive()
        .default(1)
        .describe("Coverage reporting interval in minutes (default 1)"),
      workers: z
        .union([z.number().int().positive(), z.literal("auto")])
        .optional()
        .describe("Number of worker threads, or 'auto' for all cores"),
      deadlock: z
        .boolean()
        .default(true)
        .describe(
          "Check for deadlock (default true). Set false for specs that end in a terminal state, or the run is reported as a violation.",
        ),
      extra_args: z
        .array(z.string())
        .optional()
        .describe(EXTRA_ARGS_DESCRIPTION),
    },
    async (params, extra) => {
      try {
        const tlaFile = resolveReadPath(params.tla_file, "TLA+ file");
        const cwd = dirname(tlaFile);
        const specName = basename(tlaFile);
        assertSafeSpecDir(cwd);

        const args: string[] = ["-modelcheck", "-tool"];

        // Config file
        const cfgFile = resolveReadPath(
          resolve(cwd, params.cfg_file ?? defaultCfgPath(tlaFile)),
          "Config file",
        );
        args.push("-config", cfgFile);

        // Coverage interval
        args.push("-coverage", String(params.interval_minutes));

        // Workers
        if (params.workers !== undefined) {
          args.push("-workers", String(params.workers));
        }

        // Deadlock: TLC's -deadlock flag DISABLES deadlock checking
        if (!params.deadlock) {
          args.push("-deadlock");
        }

        // Extra args
        if (params.extra_args) {
          args.push(...sanitizeExtraArgs(params.extra_args));
        }

        // Redirect TLC checkpoint metadata to a temp directory so it
        // doesn't pollute the user's project with states/ subdirectories.
        const metaDir = mkdtempSync(join(tmpdir(), "tlc-meta-"));
        args.push("-metadir", metaDir);

        // Spec file goes last
        args.push(specName);

        let result;
        try {
          result = await runJava({
            className: "tlc2.TLC",
            args,
            cwd,
            signal: extra?.signal,
          });
        } finally {
          try {
            rmSync(metaDir, { recursive: true, force: true });
          } catch {
            /* best-effort */
          }
        }

        const output = combineOutput(result);
        const parsed = parseTlcOutput(output);
        if (result.timedOut) {
          parsed.errors.push({
            message: "TLC process killed: timeout exceeded",
          });
        }
        const status = deriveStatus(parsed, result.timedOut);

        return formatToolResponse({
          status,
          states_found: parsed.statesFound ?? 0,
          distinct_states: parsed.statesDistinct ?? 0,
          duration: parsed.duration ?? null,
          coverage: parsed.coverage,
          errors: parsed.errors,
          raw_output: output,
        });
      } catch (err: unknown) {
        return formatToolError(err);
      }
    },
  );
}
