import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawn } from "node:child_process";
import path from "node:path";

const projectRoot = path.resolve(__dirname, "../..");
const serverCommand = {
  command: process.execPath,
  args: ["--import", "tsx", path.join(projectRoot, "src/index.ts")],
  cwd: projectRoot,
};

export type ServerEnv = Record<string, string>;
type QueryParam = string | number | boolean | null;

export interface ToolOutcome {
  isError: boolean;
  text: string;
}

export interface ConnectedServer {
  client: Client;

  callTool(name: string, args?: Record<string, unknown>): Promise<ToolOutcome>;

  query(sql: string, params?: QueryParam[]): Promise<any>;

  queryError(sql: string, params?: QueryParam[]): Promise<string>;

  close(): Promise<void>;
}

export async function connectToServer(env: ServerEnv): Promise<ConnectedServer> {
  const client = new Client({ name: "jest", version: "1.0.0" });
  const transport = new StdioClientTransport({ ...serverCommand, env, stderr: "pipe" });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => (stderr += chunk));
  await client.connect(transport).catch((error) => {
    throw new Error(`Server did not start: ${stderr}`, { cause: error });
  });

  async function callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as { text: string }[];
    return { isError: result.isError === true, text: content.text };
  }

  return {
    client,
    callTool,
    async query(sql, params) {
      const { isError, text } = await callTool("query", { sql, params });
      if (isError) {
        throw new Error(`Query failed: ${text}`);
      }
      return JSON.parse(text);
    },
    async queryError(sql, params) {
      const { isError, text } = await callTool("query", { sql, params });
      if (!isError) {
        throw new Error(`Query should have failed but returned: ${text}`);
      }
      return text;
    },
    close: () => client.close(),
  };
}

export function runServerUntilExit(
  env: ServerEnv
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const { command, args, cwd } = serverCommand;
    const server = spawn(command, args, { cwd, env: { ...getDefaultEnvironment(), ...env } });
    let stdout = "";
    let stderr = "";
    server.stdout.on("data", (chunk) => (stdout += chunk));
    server.stderr.on("data", (chunk) => (stderr += chunk));
    server.once("error", reject);
    server.once("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
  });
}
