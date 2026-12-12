import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { MySqlContainer, type StartedMySqlContainer } from "@testcontainers/mysql";
import {
  type ConnectedServer,
  connectToServer,
  runServerUntilExit,
  type ServerEnv,
} from "./support/mcp-server-process";
import { SSH_PASSWORD, SSH_USER, type SshTestServer, startSshTestServer } from "./support/ssh-test-server";

const IMAGE_PULL_AND_STARTUP_TIMEOUT_MS = 300_000;
const POOL_SIZE = 10;

jest.setTimeout(30_000);

let mysql: StartedMySqlContainer;
let mysqlEnv: ServerEnv;
let readWriteServer: ConnectedServer;

beforeAll(async () => {
  mysql = await new MySqlContainer("mysql:8.0").start();
  mysqlEnv = {
    MYSQL_HOST: mysql.getHost(),
    MYSQL_PORT: String(mysql.getPort()),
    MYSQL_USER: mysql.getUsername(),
    MYSQL_PASSWORD: mysql.getUserPassword(),
    MYSQL_DATABASE: mysql.getDatabase(),
  };
  readWriteServer = await connectToServer({ ...mysqlEnv, MYSQL_READONLY: "false", ENVIRONMENT: "staging" });
}, IMAGE_PULL_AND_STARTUP_TIMEOUT_MS);

afterAll(async () => {
  await readWriteServer?.close();
  await mysql?.stop();
}, 60_000);

beforeEach(async () => {
  await readWriteServer.query("DROP TABLE IF EXISTS products");
  await readWriteServer.query(
    "CREATE TABLE products (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50), price DECIMAL(10,2), details JSON)"
  );
  await readWriteServer.query("INSERT INTO products (name, price, details) VALUES (?, ?, ?), (?, ?, ?)", [
    "Maçã", 1.5, '{"color":"red"}',
    "Pear", 2.25, null,
  ]);
});

async function countProducts(): Promise<number> {
  const [{ total }] = await readWriteServer.query("SELECT COUNT(*) AS total FROM products");
  return total;
}

describe("read-write mode", () => {
  test("describes itself as read-write", () => {
    const instructions = readWriteServer.client.getInstructions();

    expect(instructions).toContain("full read-write access");
    expect(instructions).toContain('environment "staging"');
  });

  test("reports the outcome of writes", async () => {
    await expect(readWriteServer.query("INSERT INTO products (name) VALUES ('Grape')")).resolves.toEqual({
      affectedRows: 1,
      insertId: 3,
      changedRows: 0,
    });
    await expect(readWriteServer.query("UPDATE products SET price = 9 WHERE id = 1")).resolves.toMatchObject({
      affectedRows: 1,
      changedRows: 1,
    });
    await expect(readWriteServer.query("DELETE FROM products")).resolves.toMatchObject({ affectedRows: 3 });
  });

  test("rejects several statements in one call", async () => {
    await expect(readWriteServer.queryError("SELECT 1; DELETE FROM products")).resolves.toMatch(/SQL syntax/);
    await expect(countProducts()).resolves.toBe(2);
  });
});

describe("read-only mode", () => {
  let server: ConnectedServer;

  beforeAll(async () => {
    server = await connectToServer(mysqlEnv);
  });

  afterAll(() => server?.close());

  test("is the default and describes itself as read-only", async () => {
    const { tools } = await server.client.listTools();

    expect(server.client.getInstructions()).toContain("READ-ONLY mode");
    expect(tools.find(({ name }) => name === "query")?.description).toContain("read-only");
  });

  test("exposes only query and get_connection_info", async () => {
    const { tools } = await server.client.listTools();

    expect(tools.map(({ name }) => name).sort()).toEqual(["get_connection_info", "query"]);
  });

  test("returns rows filtered by parameters", async () => {
    await expect(server.query("SELECT * FROM products WHERE name = ? AND id = ?", ["Maçã", 1])).resolves.toEqual([
      { id: 1, name: "Maçã", price: "1.50", details: { color: "red" } },
    ]);
  });

  test("treats parameters as values, not as SQL", async () => {
    await expect(server.query("SELECT * FROM products WHERE name = ?", ["' OR '1'='1"])).resolves.toEqual([]);
  });

  test("accepts null and boolean parameters", async () => {
    await expect(server.query("SELECT ? IS NULL AS is_null, ? = 1 AS is_true", [null, true])).resolves.toEqual([
      { is_null: 1, is_true: 1 },
    ]);
  });

  test.each(["SHOW TABLES", "DESCRIBE products", "EXPLAIN SELECT * FROM products"])("runs %s", async (sql) => {
    await expect(server.query(sql)).resolves.not.toHaveLength(0);
  });

  test("rejects parameters of unsupported types", async () => {
    const { isError } = await server.callTool("query", { sql: "SELECT ?", params: [{ nested: true }] });

    expect(isError).toBe(true);
  });

  test("returns MySQL errors as tool errors and keeps working", async () => {
    await expect(server.queryError("SELECT * FROM missing_table")).resolves.toMatch(/doesn't exist/);
    await expect(server.query("SELECT 1 AS one")).resolves.toEqual([{ one: 1 }]);
  });

  test.each(["DELETE FROM products", "SET SESSION TRANSACTION READ WRITE"])("the guard rejects %s", async (sql) => {
    await expect(server.queryError(sql)).resolves.toMatch(/^Read-only mode:/);
    await expect(countProducts()).resolves.toBe(2);
  });

  test("MySQL blocks writes the guard lets through, on every pooled connection", async () => {
    const onEveryPooledConnection = <T>(run: () => Promise<T>) => Promise.all(Array.from({ length: POOL_SIZE }, run));
    const connections = await onEveryPooledConnection(() => server.query("SELECT CONNECTION_ID() AS id, SLEEP(0.5)"));
    expect(new Set(connections.map(([{ id }]) => id)).size).toBe(POOL_SIZE);

    const errors = await onEveryPooledConnection(() =>
      server.queryError("WITH ids AS (SELECT 1 AS id) DELETE FROM products WHERE id IN (SELECT id FROM ids)")
    );

    errors.forEach((error) => expect(error).toMatch(/READ ONLY transaction/));
    await expect(countProducts()).resolves.toBe(2);
  });

  test("get_connection_info shows the settings without the password", async () => {
    const { text } = await server.callTool("get_connection_info");

    expect(JSON.parse(text)).toEqual({
      host: mysqlEnv.MYSQL_HOST,
      port: Number(mysqlEnv.MYSQL_PORT),
      user: mysqlEnv.MYSQL_USER,
      database: mysqlEnv.MYSQL_DATABASE,
      sshTunnel: null,
    });
  });
});

describe("through an SSH tunnel", () => {
  let sshServer: SshTestServer;
  let server: ConnectedServer;

  beforeAll(async () => {
    sshServer = await startSshTestServer();
    server = await connectToServer({
      ...mysqlEnv,
      SSH_HOST: sshServer.host,
      SSH_PORT: String(sshServer.port),
      SSH_USER,
      SSH_PASSWORD,
      SSH_HOST_FINGERPRINT: sshServer.hostFingerprint,
    });
  });

  afterAll(async () => {
    await server?.close();
    await sshServer?.close();
  });

  test("queries the database", async () => {
    await expect(server.query("SELECT name FROM products WHERE id = 2")).resolves.toEqual([{ name: "Pear" }]);
    expect(sshServer.acceptedLogins()).toBe(1);
  });

  test("get_connection_info reports the address seen from the SSH server", async () => {
    const { text } = await server.callTool("get_connection_info");

    expect(JSON.parse(text)).toMatchObject({
      host: mysqlEnv.MYSQL_HOST,
      port: Number(mysqlEnv.MYSQL_PORT),
      sshTunnel: `${SSH_USER}@${sshServer.host}:${sshServer.port}`,
    });
    expect(text).not.toContain(SSH_PASSWORD);
  });
});

test("starts when MySQL has no cached caching_sha2_password login", async () => {
  await mysql.executeQuery("FLUSH PRIVILEGES", [], true);

  const server = await connectToServer(mysqlEnv);
  await server.close();
});

describe("startup failures", () => {
  test.each<[string, ServerEnv, string | RegExp]>([
    ["MYSQL_DATABASE is missing", { MYSQL_DATABASE: "" }, "MYSQL_DATABASE environment variable is required."],
    ["MYSQL_PORT is invalid", { MYSQL_PORT: "70000" }, "MYSQL_PORT must be an integer between 1 and 65535."],
    ["the MySQL password is wrong", { MYSQL_PASSWORD: "wrong" }, /Access denied/],
    ["SSH_USER is missing", { SSH_HOST: "127.0.0.1" }, "SSH_USER environment variable is required"],
    ["SSH_PORT is invalid", { SSH_HOST: "127.0.0.1", SSH_USER, SSH_PORT: "0" }, "SSH_PORT must be an integer"],
    ["SSH credentials are missing", { SSH_HOST: "127.0.0.1", SSH_USER }, "SSH_PRIVATE_KEY_PATH or SSH_PASSWORD"],
  ])("exits with code 1 and a clean stdout when %s", async (_reason, env, expectedError) => {
    const { exitCode, stdout, stderr } = await runServerUntilExit({ ...mysqlEnv, ...env });

    expect(stderr).toMatch(expectedError);
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });
});
