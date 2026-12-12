# mysql-mcp-server

MCP server for MySQL.

## Available tools

| Tool | Description |
|---|---|
| `query` | Runs an SQL query (read-only by default); use MySQL syntax to explore the data |
| `get_connection_info` | Shows the current connection settings (without the password) |

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `ENVIRONMENT` | `development` | Environment name shown in the server instructions |
| `MYSQL_HOST` | `localhost` | MySQL server host |
| `MYSQL_PORT` | `3306` | Port |
| `MYSQL_USER` | `root` | User |
| `MYSQL_PASSWORD` | *(empty)* | Password |
| `MYSQL_DATABASE` | *(required)* | Default database |
| `MYSQL_READONLY` | `true` | Starts in read-only mode (accepts only `SELECT`, `SHOW`, `DESCRIBE`, `EXPLAIN` and `WITH`); set `false` to allow writes |

### SSH tunnel (optional)

When `SSH_HOST` is set, the server opens its own SSH tunnel and connects to MySQL through it. In that case, `MYSQL_HOST`/`MYSQL_PORT` are the address of MySQL **as seen from the SSH server** (e.g. `127.0.0.1` if MySQL runs on the bastion itself). The tunnel is reopened automatically if the SSH connection drops.

| Variable | Default | Description |
|---|---|---|
| `SSH_HOST` | *(empty)* | SSH server host; enables the tunnel |
| `SSH_PORT` | `22` | SSH port |
| `SSH_USER` | *(required with tunnel)* | SSH user |
| `SSH_PRIVATE_KEY_PATH` | *(empty)* | Path to the private key (OpenSSH or PEM) |
| `SSH_PASSPHRASE` | *(empty)* | Passphrase of the private key |
| `SSH_PASSWORD` | *(empty)* | SSH password, as an alternative to the key |
| `SSH_HOST_FINGERPRINT` | *(empty)* | Expected host fingerprint (`SHA256:...`); without it, any host key is accepted |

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

To keep passwords out of the client's config file, launch the server through mcp-vault, which reads them from the OS keyring.

## Global installation

```bash
cd mysql-mcp-server
npm install
npm run build
npm install -g .
```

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
