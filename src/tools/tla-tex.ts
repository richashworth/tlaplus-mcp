/**
 * tla_tex — Typeset a TLA+ module with TLATeX.
 */

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runJava } from "../lib/process.js";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { absolutePath } from "../lib/schemas.js";
import { assertSafeSpecDir, resolveReadPath } from "../lib/paths.js";
import {
  combineOutput,
  formatToolResponse,
  formatToolError,
} from "../lib/tool-helpers.js";

export function registerTlaTex(server: McpServer): void {
  server.tool(
    "tla_tex",
    "Typeset a TLA+ specification into a PDF or DVI file using TLATeX. Requires a LaTeX installation (pdflatex or latex) to be available.",
    {
      tla_file: absolutePath.describe(
        "Absolute path to the .tla file to typeset",
      ),
      shade: z.boolean().default(false).describe("Add shading to comments"),
      number: z.boolean().default(false).describe("Add line numbers"),
      no_pcal_shade: z
        .boolean()
        .default(false)
        .describe("Do not shade PlusCal code"),
      gray_level: z
        .number()
        .default(0.85)
        .describe("Gray level for shading (0 = black, 1 = white)"),
      output_format: z
        .enum(["pdf", "dvi"])
        .default("pdf")
        .describe("Output format"),
    },
    async (
      { tla_file, shade, number, no_pcal_shade, gray_level, output_format },
      extra,
    ) => {
      try {
        const tlaFile = resolveReadPath(tla_file, "TLA+ file");
        assertSafeSpecDir(dirname(tlaFile));
        // Check for LaTeX availability
        const latexCmd = output_format === "pdf" ? "pdflatex" : "latex";
        try {
          execFileSync(latexCmd, ["--version"], { stdio: "pipe" });
        } catch {
          return formatToolError(
            new Error(
              `${latexCmd} not found on PATH. Install a LaTeX distribution (e.g., texlive or mactex) to use TLATeX.`,
            ),
          );
        }

        const args: string[] = [];

        if (shade) {
          args.push("-shade");
        }
        if (number) {
          args.push("-number");
        }
        if (no_pcal_shade) {
          args.push("-noPcalShade");
        }
        if (gray_level !== 0.85) {
          args.push("-grayLevel", String(gray_level));
        }
        if (output_format === "pdf") {
          args.push("-latexCommand", "pdflatex");
        }

        args.push(tlaFile);

        // TLATeX writes its .tex/.dvi/.pdf into the working directory.
        const result = await runJava({
          className: "tla2tex.TLA",
          args,
          cwd: dirname(tlaFile),
          signal: extra?.signal,
        });

        const output = combineOutput(result);
        const success = result.exitCode === 0;

        // Determine output file path
        const ext = output_format === "pdf" ? ".pdf" : ".dvi";
        const outputFile = tlaFile.replace(/\.tla$/, ext);

        let error: string | null = null;
        if (!success) {
          const errMatch = output.match(
            /(?:Error|Exception|error):\s*(.+?)(?:\n|$)/i,
          );
          error = errMatch
            ? errMatch[1].trim()
            : `TLATeX exited with code ${result.exitCode}`;
        }

        return formatToolResponse({
          status: success ? "success" : "error",
          success,
          output_file: success ? outputFile : null,
          error,
          raw_output: output,
        });
      } catch (err: unknown) {
        return formatToolError(err);
      }
    },
  );
}
