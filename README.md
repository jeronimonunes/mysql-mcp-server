# mysql-mcp-server

MCP server for MySQL, built to give AI agents safe access to real databases, including ones behind a bastion.

## Why this one

- **Read-only by default, enforced by MySQL itself.** Every connection runs `SET SESSION TRANSACTION READ ONLY`, so
  the server rejects writes even when they hide inside a read statement (`WITH ... DELETE`). On top of that, a guard
  accepts only `SELECT`, `SHOW`, `DESCRIBE`, `EXPLAIN` and `WITH`, which stops a query from switching the session back
  to read-write, and blocks `INTO OUTFILE`/`INTO DUMPFILE`. Writes need an explicit `MYSQL_READONLY=false`.
- **Built-in SSH tunnel.** Set `SSH_HOST` and the server connects through a bastion by itself: no `ssh -L` running in
  another terminal, no local `ssh` client needed. It checks the host key fingerprint when given one, and reopens the
  tunnel after a network drop.
- **Two tools, few tokens.** Only `query` and `get_connection_info`. Schema exploration goes through `query`
  (`SHOW TABLES`, `DESCRIBE`), so the tool list costs the client almost nothing in context.
- **Prepared statements.** `query` takes `params`, and every call runs through `execute`, one statement at a time.
- **Tells the agent where it is.** The server instructions include the environment name (`ENVIRONMENT`, e.g.
  `production`) and the access mode, so the agent knows what it is connected to before running anything.
- **Fails fast.** It tests the connection at startup and exits if MySQL or the tunnel is unreachable, instead of
  coming up and failing on the first query.
- **Tested against real servers.** Integration tests run MySQL in Docker (Testcontainers) and an in-process SSH server,
  talking to the server through a real MCP client.

## Available tools

| Tool                  | Description                                                                         |
|-----------------------|-------------------------------------------------------------------------------------|
| `query`               | Runs an SQL query (read-only by default); use MySQL syntax to explore the data     |
| `get_connection_info` | Shows the current connection settings (without the password)                        |

## Environment variables

| Variable         | Default        | Description                                                                                                                  |
|------------------|----------------|------------------------------------------------------------------------------------------------------------------------------|
| `ENVIRONMENT`    | `development`  | Environment name shown in the server instructions                                                                            |
| `MYSQL_HOST`     | `localhost`    | MySQL server host                                                                                                            |
| `MYSQL_PORT`     | `3306`         | Port                                                                                                                         |
| `MYSQL_USER`     | `root`         | User                                                                                                                         |
| `MYSQL_PASSWORD` | *(empty)*      | Password                                                                                                                     |
| `MYSQL_DATABASE` | *(required)*   | Default database                                                                                                             |
| `MYSQL_READONLY` | `true`         | Starts in read-only mode (accepts only `SELECT`, `SHOW`, `DESCRIBE`, `EXPLAIN` and `WITH`); set `false` to allow writes      |

### SSH tunnel (optional)

When `SSH_HOST` is set, the server opens its own SSH tunnel and connects to MySQL through it. In that case,
`MYSQL_HOST`/`MYSQL_PORT` are the address of MySQL **as seen from the SSH server** (e.g. `127.0.0.1` if MySQL runs on
the bastion itself). The tunnel is reopened automatically if the SSH connection drops.

| Variable               | Default                   | Description                                                                   |
|------------------------|---------------------------|-------------------------------------------------------------------------------|
| `SSH_HOST`             | *(empty)*                 | SSH server host; enables the tunnel                                           |
| `SSH_PORT`             | `22`                      | SSH port                                                                      |
| `SSH_USER`             | *(required with tunnel)*  | SSH user                                                                      |
| `SSH_PRIVATE_KEY_PATH` | *(empty)*                 | Path to the private key (OpenSSH or PEM)                                      |
| `SSH_PASSPHRASE`       | *(empty)*                 | Passphrase of the private key                                                 |
| `SSH_PASSWORD`         | *(empty)*                 | SSH password, as an alternative to the key                                    |
| `SSH_HOST_FINGERPRINT` | *(empty)*                 | Expected host fingerprint (`SHA256:...`); without it, any host key is accepted |

To get the fingerprint: `ssh-keyscan -t ed25519 bastion.example.com | ssh-keygen -lf -`.

```json
"env": {
  "MYSQL_HOST": "db-internal.example.com",
  "MYSQL_USER": "app",
  "MYSQL_PASSWORD": "<your-password>",
  "MYSQL_DATABASE": "<your-database>",
  "SSH_HOST": "bastion.example.com",
  "SSH_USER": "deploy",
  "SSH_PRIVATE_KEY_PATH": "C:/Users/you/.ssh/id_ed25519",
  "SSH_HOST_FINGERPRINT": "SHA256:..."
}
```

To keep passwords out of the client's config file, launch the server through
[mcp-vault](https://github.com/jeronimonunes/mcp-vault), which reads them from the OS keyring.

## Global installation

```bash
npm install -g @jeronimonunes/mysql-mcp-server
```

This puts the `mysql-mcp-server` command on your `PATH`.

To run it from a clone without installing, see [With git clone instead of install](#with-git-clone-instead-of-install).

## VS Code (GitHub Copilot)

Add to your `mcp.json` (User or Workspace):

```json
{
  "servers": {
    "mysql": {
      "type": "stdio",
      "command": "mysql-mcp-server",
      "env": {
        "MYSQL_HOST": "127.0.0.1",
        "MYSQL_PORT": "3306",
        "MYSQL_USER": "root",
        "MYSQL_PASSWORD": "<your-password>",
        "MYSQL_DATABASE": "<your-database>"
      }
    }
  }
}
```

## Claude Desktop

In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mysql": {
      "command": "mysql-mcp-server",
      "env": {
        "MYSQL_HOST": "127.0.0.1",
        "MYSQL_USER": "root",
        "MYSQL_PASSWORD": "<your-password>",
        "MYSQL_DATABASE": "<your-database>"
      }
    }
  }
}
```

## With git clone instead of install

Instead of `npm install -g`, you can run the server straight from a clone of this repository.
The benefit: it keeps working across Node reinstalls and upgrades. With a version manager (nvm, fnm, volta), each Node version has its own global packages, so a global install disappears when you switch versions; a clone stays in its folder and works with whichever `node` is current.

### Install

```bash
git clone https://github.com/jeronimonunes/mysql-mcp-server.git
cd mysql-mcp-server
npm install
```

`npm install` also compiles the TypeScript into `dist/`. To update, run `git pull` and `npm install` again in that folder.

The clients then launch `node` with the absolute path to `dist/index.js`. Escape `\` as `\\` inside JSON strings on Windows.

### VS Code (GitHub Copilot)

Add to your `mcp.json` (User or Workspace):

```json
{
  "servers": {
    "mysql": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/mysql-mcp-server/dist/index.js"],
      "env": {
        "MYSQL_HOST": "127.0.0.1",
        "MYSQL_PORT": "3306",
        "MYSQL_USER": "root",
        "MYSQL_PASSWORD": "<your-password>",
        "MYSQL_DATABASE": "<your-database>"
      }
    }
  }
}
```

### Claude Desktop

In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mysql": {
      "command": "node",
      "args": ["/path/to/mysql-mcp-server/dist/index.js"],
      "env": {
        "MYSQL_HOST": "127.0.0.1",
        "MYSQL_USER": "root",
        "MYSQL_PASSWORD": "<your-password>",
        "MYSQL_DATABASE": "<your-database>"
      }
    }
  }
}
```

### With mcp-vault

To keep `MYSQL_PASSWORD` out of the config file, clone [mcp-vault](https://github.com/jeronimonunes/mcp-vault) too, store the password with `node set-secret.js mysql/MYSQL_PASSWORD` in its folder, and wrap the server:

```json
"mysql": {
  "command": "node",
  "args": [
    "/path/to/mcp-vault/index.js",
    "MYSQL_PASSWORD=mysql/MYSQL_PASSWORD",
    "--",
    "node", "/path/to/mysql-mcp-server/dist/index.js"
  ],
  "env": {
    "MYSQL_HOST": "127.0.0.1",
    "MYSQL_USER": "root",
    "MYSQL_DATABASE": "<your-database>"
  }
}
```

## Tests

```bash
npm test            # all tests; the integration ones need Docker
npm run test:unit   # only the ones that don't need Docker
npm run typecheck   # type-check the code and the tests
```

The server runs on Node.js 20 or newer, but the tests need Node.js 22.22 or newer (a Testcontainers requirement).

## Usage examples

**Run a query:**

```
query: SELECT * FROM users LIMIT 10
```

**Explore databases, tables and columns:**

```
query: SHOW DATABASES
query: SHOW TABLES
query: DESCRIBE users
```

**Prepared statement:**

```
query: { "sql": "SELECT * FROM users WHERE id = ?", "params": [42] }
```

## License

[MIT](LICENSE)
