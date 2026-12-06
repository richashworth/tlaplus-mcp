/**
 * tla_evaluate — Evaluate a TLA+ expression using TLC.
 */

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runJava } from "../lib/process.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { absolutePath } from "../lib/schemas.js";
import { resolveWritePath } from "../lib/paths.js";
import {
  combineOutput,
  formatToolResponse,
  formatToolError,
  writeOrInline,
} from "../lib/tool-helpers.js";

/**
 * PrintT writes unmarked text between TLC's "Starting..." message (2185) and
 * the next tool-mode message. Values may span several lines.
 */
function extractValue(stdout: string): string | null {
  const match = stdout.match(
    /^@!@!@ENDMSG 2185 @!@!@\r?\n([\s\S]*?)^@!@!@STARTMSG /m,
  );
  return match?.[1].trim() || null;
}

/** Collect what TLC and SANY reported about a failed run. */
function extractError(output: string, exitCode: number | null): string {
  // SANY reports parse and semantic errors as plain text before it finishes.
  const sany = output.match(
    /^@!@!@ENDMSG 2220 @!@!@\r?\n([\s\S]*?)^@!@!@STARTMSG 2219/m,
  );
  const sanyText = (sany?.[1] ?? "")
    .split(/\r?\n/)
    .filter((l) => !/^(Parsing file|Semantic processing)/.test(l))
    .join("\n")
    .trim();

  // TLC errors are severity-1 messages, which may nest.
  const tlcText: string[] = [];
  let depth = 0;
  for (const line of output.split(/\r?\n/)) {
    if (/^@!@!@STARTMSG \d+:[1-9]/.test(line)) depth++;
    else if (line.startsWith("@!@!@STARTMSG")) continue;
    else if (line.startsWith("@!@!@ENDMSG")) depth = Math.max(0, depth - 1);
    else if (depth > 0) tlcText.push(line);
  }

  const text = [sanyText, tlcText.join("\n").trim()].filter(Boolean).join("\n");
  if (text) return text;
  const plain = output.match(/Error:\s*(.+)/);
  return plain ? plain[1].trim() : `TLC exited with code ${exitCode}`;
}

export function registerTlaEvaluate(server: McpServer): void {
  server.tool(
    "tla_evaluate",
    "Evaluate a constant TLA+ expression using TLC. Creates a temporary spec that prints the result of the expression.",
    {
      expression: z
        .string()
        .describe(
          "TLA+ expression to evaluate (e.g., '1 + 2', '{1,2,3} \\\\union {4,5}')",
        ),
      imports: z
        .array(z.string())
        .optional()
        .describe(
          "Modules to EXTEND (e.g., ['Integers', 'Sequences']). Defaults to ['Integers', 'Sequences', 'FiniteSets', 'TLC']",
        ),
      output_file: absolutePath
        .optional()
        .describe(
          "Optional. If provided, raw TLC output is written to this file and the response contains output_file instead of raw_output.",
        ),
    },
    async ({ expression, imports, output_file }, extra) => {
      const modules = imports ?? ["Integers", "Sequences", "FiniteSets", "TLC"];

      // Validate import names to prevent injection via EXTENDS clause
      const validModuleName = /^[A-Za-z_][A-Za-z0-9_]*$/;
      for (const mod of modules) {
        if (!validModuleName.test(mod)) {
          return formatToolError(
            new Error(
              `Invalid module name: "${mod}". Module names must match [A-Za-z_][A-Za-z0-9_]*.`,
            ),
          );
        }
      }
      let outputFile: string | undefined;
      try {
        outputFile =
          output_file && resolveWritePath(output_file, "output_file");
      } catch (err: unknown) {
        return formatToolError(err);
      }

      const id = randomUUID().replace(/-/g, "").slice(0, 12);
      const moduleName = `TlaEval_${id}`;
      // A private directory, so EXTENDS can't pick up modules planted in the
      // shared tmpdir and TLC's states/ metadata is cleaned up with it.
      const dir = mkdtempSync(join(tmpdir(), "tla-eval-"));
      const tlaPath = join(dir, `${moduleName}.tla`);
      const cfgPath = join(dir, `${moduleName}.cfg`);

      const tlaContent = [
        `---- MODULE ${moduleName} ----`,
        modules.length > 0 ? `EXTENDS ${modules.join(", ")}` : "",
        `ASSUME PrintT(${expression})`,
        `====`,
      ]
        .filter(Boolean)
        .join("\n");

      const cfgContent = "\\* empty config\n";

      try {
        writeFileSync(tlaPath, tlaContent, "utf-8");
        writeFileSync(cfgPath, cfgContent, "utf-8");

        const result = await runJava({
          className: "tlc2.TLC",
          args: [
            "-tool",
            "-config",
            cfgPath,
            "-metadir",
            join(dir, "states"),
            tlaPath,
          ],
          cwd: dir,
          signal: extra?.signal,
          timeout: 30,
        });

        const output = combineOutput(result);
        const evaluated = extractValue(result.stdout);

        // A failed run can still print text first, so the exit code decides.
        let error: string | null = null;
        if (result.timedOut) {
          error = "TLC process killed: timeout exceeded";
        } else if (result.exitCode !== 0) {
          error = extractError(output, result.exitCode);
        } else if (evaluated === null) {
          error = "No value found in TLC output";
        }

        return formatToolResponse({
          status: error ? "error" : "success",
          result: error ? null : evaluated,
          error,
          ...writeOrInline(output, outputFile),
        });
      } catch (err: unknown) {
        return formatToolError(err);
      } finally {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          /* best-effort */
        }
      }
    },
  );
}
