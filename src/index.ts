#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import mysql from "mysql2/promise";
import { z } from "zod";
import process from "node:process";
import { assertReadOnlyStatement } from "./read-only-guard";
import { openSshTunnel, type SshTunnel } from "./ssh-tunnel";

const environment = process.env.ENVIRONMENT ?? "development";
const host = process.env.MYSQL_HOST ?? "localhost";
const port = Number(process.env.MYSQL_PORT ?? 3306);
const user = process.env.MYSQL_USER ?? "root";
const password = process.env.MYSQL_PASSWORD ?? "";
const database = process.env.MYSQL_DATABASE;
const readonly = (process.env.MYSQL_READONLY ?? "true") !== "false";

const sshHost = process.env.SSH_HOST;
const sshPort = Number(process.env.SSH_PORT ?? 22);
const sshUser = process.env.SSH_USER;

const queryParams = z
  .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .optional()
  .describe("Optional parameters for prepared statements");

async function startServer(): Promise<void> {
  if (!database) {
    throw new Error("MYSQL_DATABASE environment variable is required.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MYSQL_PORT must be an integer between 1 and 65535.");
  }

  const sshTunnel = sshHost ? await openSshTunnelFromEnv(sshHost) : undefined;

  const pool = mysql.createPool({
    host: sshTunnel?.localHost ?? host,
    port: sshTunnel?.localPort ?? port,
    user,
    password,
    database,
    waitForConnections: true,
    connectionLimit: 10,
    enableCleartextPlugin: true,
    // Without TLS, caching_sha2_password (the MySQL 8 default) needs this whenever the server has not cached the login.
    allowPublicKeyRetrieval: true,
  });

  if (readonly) {
    pool.on("connection", (connection) => {
      connection.query("SET SESSION TRANSACTION READ ONLY");
    });
  }

  try {
    const testConnection = await pool.getConnection();
    testConnection.release();

    const server = new McpServer({
      name: "mysql-mcp-server",
      version: "1.0.0",
    }, {
      instructions: readonly
        ? `This server is connected to "${database}" database on environment "${environment}" in READ-ONLY mode. Only SELECT, SHOW, DESCRIBE, EXPLAIN, and WITH queries are allowed. Do not attempt INSERT, UPDATE, DELETE, DROP, CREATE, ALTER, or any other write operations.`
        : `This server is connected to "${database}" database on environment "${environment}" with full read-write access.`,
    });

    server.registerTool(
      "query",
      {
        description: readonly
          ? "Execute a read-only SQL query. Use SQL statements such as SHOW DATABASES, SHOW TABLES, and DESCRIBE to inspect the database."
          : "Execute a SQL query and return the results.",
        inputSchema: {
          sql: z.string().describe("SQL query to execute"),
          params: queryParams,
        },
      },
      async ({ sql, params = [] }) => {
        if (readonly) {
          assertReadOnlyStatement(sql);
        }

        const [rows] = await pool.execute(sql, params);

        if (Array.isArray(rows)) {
          return {
            content: [
              { type: "text" as const, text: JSON.stringify(rows, null, 2) },
            ],
          };
        }

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  affectedRows: rows.affectedRows,
                  insertId: rows.insertId,
                  changedRows: rows.changedRows,
                },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    server.registerTool(
      "get_connection_info",
      {
        description: "Show the active connection settings without the password",
        inputSchema: {},
      },
      async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                host,
                port,
                user,
                database,
                sshTunnel: sshHost ? `${sshUser}@${sshHost}:${sshPort}` : null,
              },
              null,
              2
            ),
          },
        ],
      })
    );

    await server.connect(new StdioServerTransport());
  } catch (error) {
    await pool.end();
    await sshTunnel?.close();
    throw error;
  }
}

async function openSshTunnelFromEnv(sshHost: string): Promise<SshTunnel> {
  if (!sshUser) {
    throw new Error("SSH_USER environment variable is required when SSH_HOST is set.");
  }
  if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
    throw new Error("SSH_PORT must be an integer between 1 and 65535.");
  }

  return openSshTunnel({
    sshHost,
    sshPort,
    sshUser,
    privateKeyPath: process.env.SSH_PRIVATE_KEY_PATH,
    passphrase: process.env.SSH_PASSPHRASE,
    password: process.env.SSH_PASSWORD,
    expectedHostFingerprint: process.env.SSH_HOST_FINGERPRINT,
    targetHost: host,
    targetPort: port,
  });
}

startServer().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
