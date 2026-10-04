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
| `MYSQL_READONLY` | `true` | Starts in read-only mode; set `false` to allow writes |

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
