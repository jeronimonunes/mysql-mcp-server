# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

An MCP server (stdio) that exposes one MySQL database, optionally through its own SSH tunnel. Configured only through
environment variables; the full list is in README.md.

## Commands

```bash
npm run build      # tsc -> dist/ (gitignored; also runs on npm install via "prepare")
npm run typecheck  # type-check src/ and tests/
npm test           # all Jest tests; the integration ones need Docker
npm run test:unit  # skips *.integration.test.ts, no Docker needed
npx jest tests/ssh-tunnel.test.ts -t "wrong password"   # one file / one test
npm start          # run dist/index.js; needs at least MYSQL_DATABASE and a reachable MySQL
```

- The server runs on Node.js 20+; the tests need Node.js 22.22+ (Testcontainers).
- There is no linter.
- `npm run dev` runs `src/index.ts` through tsx, which does not type-check; use `npm run typecheck` for that.
- MCP clients run `dist/index.js`, so source changes need a build and a server restart to take effect.

To exercise the tools by hand, with the `MYSQL_*` variables set:
`npx @modelcontextprotocol/inspector node dist/index.js`.

### Tests

- `tests/server.integration.test.ts` starts MySQL with Testcontainers and talks to `src/index.ts` (run through tsx, so
  no build is needed) with a real MCP client. The SSH server is an in-process `ssh2` one, in `tests/support/`.
- Jest compiles TypeScript with `@swc/jest`, which does not type-check. `ts-jest` does not support TypeScript 7.

## Architecture

`src/index.ts` reads the environment, then starts in order: SSH tunnel (if `SSH_HOST` is set), mysql2 pool, a test
connection, tool registration, stdio transport. Any failure closes the pool and tunnel and exits with code 1, so the
server never comes up without a working database.

- **stdout belongs to the MCP protocol.** Log only to stderr (`process.stderr.write`).
- **Few tools on purpose.** The tool set was cut down to `query` and `get_connection_info` to save client tokens. Schema
  exploration goes through `query` (`SHOW TABLES`, `DESCRIBE`), not dedicated tools.
- **Read-only mode** (the default; only `MYSQL_READONLY=false` turns it off) has two layers that depend on each other.
  `src/read-only-guard.ts` only accepts statements starting with SELECT, SHOW, DESCRIBE, EXPLAIN or WITH, which stops a
  query from switching the session back to read-write. MySQL blocks the writes the guard lets through (e.g.
  `WITH ... DELETE`), because each new pool connection runs `SET SESSION TRANSACTION READ ONLY`. The server
  `instructions` and the `query` description also change with the mode; keep them in sync with it.
- **`query` uses `pool.execute`** (prepared statements): one statement per call, and statements MySQL cannot prepare
  fail. Calls may land on different pooled connections, so session state does not carry over between them.

`src/ssh-tunnel.ts` listens on a random `127.0.0.1` port and forwards each connection over SSH; the pool connects to
that port. With a tunnel, `MYSQL_HOST`/`MYSQL_PORT` are resolved from the SSH server's side, and `get_connection_info`
reports those rather than the local port. The first SSH connection is made at startup; after a drop, the next MySQL
connection reopens it. Without `SSH_HOST_FINGERPRINT`, any host key is accepted.

## Conventions

- Everything is in English: README, docs, code, comments, tool descriptions and error messages.
- New environment variables go in the README tables.
