# tlaplus-mcp

MCP server that exposes the TLA+ toolchain (TLC, SANY, PlusCal, TLATeX) as structured JSON tools over the [Model Context Protocol](https://modelcontextprotocol.io).

```
Any MCP client               tlaplus-mcp                    TLA+ toolchain
┌────────────┐           ┌──────────────────┐           ┌──────────────────┐
│ Claude Code│           │  tla_parse       │           │  TLC (checker)   │
│ Cursor     │───MCP────▶│  tlc_check       │───Java───▶│  SANY (parser)   │
│ custom app │  (stdio)  │  tlc_simulate    │           │  PlusCal         │
└────────────┘           │  tla_evaluate    │           │  TLATeX          │
                         │  pcal_translate  │           └──────────────────┘
                         │  tlc_coverage    │
                         │  tla_state_graph │
                         │  tlc_generate_   │
                         │    trace_spec    │
                         │  tla_tex         │
                         │                  │
                         │  tla://specs     │
                         │  tla://spec/{f}  │
                         │  tla://output    │
                         └──────────────────┘
```

## Related projects

- **[tlaplus-workflow](https://github.com/richashworth/tlaplus-workflow)** — a Claude Code plugin built on this server. It adds a guided pipeline (interview → specify → review → verify), so you can get a model-checked spec without learning TLA+. It installs this server for you.

## Installation

```bash
npx -y @richashworth/tlaplus-mcp
```

The server never downloads `tla2tools.jar`, so get it once yourself: download [v1.7.4](https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar) and save it as `~/.tlaplus-mcp/lib/tla2tools-1.7.4.jar`, or point `TLC_JAR_PATH` at your copy. The jar's SHA-256 is checked against the pinned v1.7.4 value before it is used:

```
936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
```

### Upgrading from an earlier version

These changes can break an existing setup:

- **The jar is no longer downloaded.** If an earlier version already saved v1.7.4 to the location above, it is still used.
- **A `TLC_JAR_PATH` jar is now checked.** To use a build other than v1.7.4, set `TLC_JAR_SHA256` to its checksum.
- **File access is confined.** Paths outside `TLAPLUS_MCP_ROOTS` are refused, as are spec directories containing `.class` files, hard-linked files, or links that dangle or lead outside the roots.
- **`extra_args` accepts only [listed flags](#configuration).**
- **Node.js 22.12+ is required.**

### Configure in Claude Code

From your project directory:

```bash
claude mcp add tlaplus -- npx -y @richashworth/tlaplus-mcp
```

Or, to share it with everyone on the project, add it to `.mcp.json` at the project root:

```json
{
  "mcpServers": {
    "tlaplus": {
      "command": "npx",
      "args": ["-y", "@richashworth/tlaplus-mcp"]
    }
  }
}
```

MCP servers run outside Claude Code's sandbox, so the tools only touch files under `TLAPLUS_MCP_ROOTS`, which defaults to the directory the server is started in. See [SECURITY.md](SECURITY.md).

## Prerequisites

- **Node.js 22.12+**
- **Java 11+** on `PATH` (runs TLC and SANY)
- **LaTeX** (optional, for `tla_tex` only)

## Tools

| Tool | Description |
|---|---|
| `tla_parse` | Syntax-check a TLA+ module with SANY |
| `tlc_check` | Run TLC model checker (exhaustive) |
| `tlc_simulate` | Run TLC in random simulation mode |
| `tla_evaluate` | Evaluate a constant TLA+ expression |
| `pcal_translate` | Translate PlusCal to TLA+ |
| `tlc_generate_trace_spec` | Generate a trace exploration spec from a counterexample |
| `tlc_coverage` | Run TLC with action coverage reporting |
| `tla_tex` | Typeset a spec as PDF via TLATeX |
| `tla_state_graph` | Parse a TLC DOT state graph into structured JSON |

All tools return structured JSON. Several include the raw tool text as `raw_output`, or write it to `output_file` when you pass one; `tlc_check` requires `output_file` and never returns the text inline. Errors are returned as `isError` responses so the LLM can adapt.

## Resources

| URI | Description |
|---|---|
| `tla://specs` | List `.tla` and `.cfg` files in the workspace |
| `tla://spec/{filename}` | Read a specific spec file |
| `tla://output/latest` | Read the most recent TLC output log |

## Configuration

| Environment variable | Description | Default |
|---|---|---|
| `TLC_JAR_PATH` | Path to `tla2tools.jar` | `~/.tlaplus-mcp/lib/tla2tools-1.7.4.jar` |
| `TLC_JAR_SHA256` | Expected SHA-256 of the `TLC_JAR_PATH` jar, to trust a build other than v1.7.4 | The pinned v1.7.4 checksum |
| `TLAPLUS_MCP_ROOTS` | Absolute directories, separated by `:` (`;` on Windows), the tools may read and write. Paths are resolved through symlinks; anything outside is refused | `TLC_WORKSPACE`, else the current working directory |
| `TLC_JAVA_OPTS` | JVM options | `-Xmx4g -XX:+UseParallelGC` |
| `TLC_TIMEOUT` | Max seconds per TLC run | `300` |
| `TLC_WORKSPACE` | Base directory for specs and the `tla://` resources | The first entry of `TLAPLUS_MCP_ROOTS`, else the current working directory |

`extra_args` on the TLC tools accepts only these flags: `-workers N|auto`, `-depth N`, `-seed N`, `-aril N`, `-dfid N`, `-fp N`, `-fpbits N`, `-fpmem N`, `-maxSetSize N`, `-coverage N`, `-checkpoint N`, `-simulate num=N`, `-deadlock`, `-continue`, `-difftrace`, `-nowarning`. Anything else is rejected.

The Java tools also open and create files in the spec's directory by names the server never sees (imported modules, `SpecTE.*`, TLATeX output), so they refuse to run when that directory contains a symlink leading outside the roots, a dangling symlink, a hard-linked file or a `.class` file (TLC loads those as operator overrides).

## Development

Development needs Node.js 22.22.1+ (for `lint-staged`).

```bash
npm run dev          # Watch mode (recompile on change)
npm test             # Run all tests (unit + integration)
npm run build        # Production build
npm run lint         # Run ESLint
npm run format:check # Check Prettier formatting
```

A pre-commit hook (husky + lint-staged) runs ESLint and Prettier on staged files. `.npmrc` sets `ignore-scripts=true`, so `npm install` doesn't install the hook: run `npm run prepare` once after cloning. CI also gates on both.

### Testing

The project has two layers of tests:

**Unit tests** (`src/**/*.test.ts` alongside source files) — test individual parsers and tool handlers in isolation with mocked Java/filesystem calls.

**Integration tests** (`src/integration.test.ts`) — use the MCP SDK's `Client` + `InMemoryTransport` to exercise the full protocol round-trip (client → transport → server → tool handler → response) without needing Java installed. These verify tool registration, schema validation, response shapes, and path confinement.

```bash
npm test                                    # Run everything
npx vitest run src/integration.test.ts      # Integration tests only
npx vitest run src/parsers/                 # Parser unit tests only
npx vitest run src/tools/                   # Tool handler unit tests only
```

