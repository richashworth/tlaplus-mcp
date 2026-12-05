# CLAUDE.md

MCP server exposing TLA+ formal verification tools (TLC, SANY, PlusCal, TLATeX) as structured JSON over the Model Context Protocol.

## Release

```bash
npm version patch   # or minor / major — bumps version, commits, tags
git push --follow-tags   # pushes main and the tag; the tag triggers the publish workflow → @richashworth/tlaplus-mcp on npm
```

The workflow publishes with the `NPM_TOKEN` repo secret: a granular npm token with read and write access to the package and "bypass two-factor authentication" enabled. It expires; an `E404` on publish usually means it has, and `EOTP` means 2FA bypass is off. After replacing it, re-run the failed workflow run (the tag can stay).

## Build & Test

Development needs Node 22.22.1+ (for `lint-staged`). `.npmrc` disables install scripts, so run `npm run prepare` once after cloning to install the pre-commit hook.

```bash
npm run build          # TypeScript compilation
npm run dev            # Watch mode
npm test               # All tests (vitest)
npm start              # Run compiled server (stdio transport)
```

Run specific test suites:
```bash
npx vitest run src/integration.test.ts
npx vitest run src/parsers/
npx vitest run src/tools/
npx vitest run src/lib/
```

## Project Structure

- `src/index.ts` — Entry point (stdio transport, graceful shutdown)
- `src/server.ts` — Server factory, registers all 9 tools + resources
- `src/lib/` — Core infra: Java detection and jar verification, subprocess spawning, path confinement, config, schemas, shared helpers
- `src/parsers/` — Output parsers for TLC stdout, TLA+ values, DOT graphs, CFG files
- `src/tools/` — 9 MCP tool handlers (tlc_check, tlc_simulate, tla_parse, tla_evaluate, pcal_translate, tlc_coverage, tla_state_graph, tlc_generate_trace_spec, tla_tex)
- `src/resources/` — MCP resources (spec listing, file reading, latest output)
- `src/test-utils.ts` — Shared test utilities (captureToolHandler, mockRunJavaResult)

## Conventions

- **TypeScript strict mode**, ES modules, target ES2022, Node 22.12+
- **Files:** kebab-case. **Types/Interfaces:** PascalCase. **Functions/vars:** camelCase. **Tool names:** snake_case.
- Tests live alongside source files (`*.test.ts`) and are excluded from the build
- All tool handlers use `formatToolResponse()` / `formatToolError()` from `src/lib/tool-helpers.ts`
- Tool registration follows: `export function registerToolName(server: McpServer): void`
- Zod schemas for parameter validation; `absolutePath` schema enforces absolute paths
- **Every file path a tool reads or writes goes through `resolveReadPath` / `resolveWritePath` (`src/lib/paths.ts`)**, which confine it to `TLAPLUS_MCP_ROOTS`; use the returned real path for the I/O. Every Java-backed tool also calls `assertSafeSpecDir` on the spec directory before running, because SANY/TLC/PlusCal/TLATeX open files there by names we never see. See `SECURITY.md`
- `extra_args` is an allowlist (`ALLOWED_EXTRA_ARGS` in `src/lib/process.ts`); never pass a flag that takes a path
- Java is spawned with an argv array and no shell
- Direct dependencies are pinned exactly (`.npmrc` has `save-exact` and `ignore-scripts`); pick versions at least 7 days old. Dependabot (`.github/dependabot.yml`) proposes updates
- Tool unit tests mock `lib/paths.js` with `passthroughPathsMock()` from `src/test-utils.ts`
- **ESLint** + **Prettier** enforced via pre-commit hook (husky + lint-staged) and CI
- Run `npm run lint:fix && npm run format` to fix issues locally

## Environment Variables

| Variable | Purpose | Default |
|---|---|---|
| `TLC_JAR_PATH` | Path to tla2tools.jar (never downloaded) | `~/.tlaplus-mcp/lib/tla2tools-1.7.4.jar` |
| `TLC_JAR_SHA256` | Expected SHA-256 for a `TLC_JAR_PATH` jar | pinned v1.7.4 value |
| `TLAPLUS_MCP_ROOTS` | Absolute dirs tools may read/write, separated by `:` (`;` on Windows) | `TLC_WORKSPACE` or cwd |
| `TLC_JAVA_OPTS` | JVM options | `-Xmx4g -XX:+UseParallelGC` |
| `TLC_TIMEOUT` | Max seconds per TLC run | `300` |
| `TLC_WORKSPACE` | Base directory for specs and `tla://` resources | first root, else cwd |

## Key Dependencies

- `@modelcontextprotocol/sdk` — MCP protocol implementation
- `zod` — Schema validation
- `vitest` — Test framework
- **Java 11+** required at runtime for TLA+ tools
