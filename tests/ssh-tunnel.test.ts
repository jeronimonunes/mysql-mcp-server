import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client, utils } from "ssh2";
import { openSshTunnel, type SshTunnel, type SshTunnelOptions } from "../src/ssh-tunnel";
import { SSH_PASSWORD, SSH_USER, type SshTestServer, startSshTestServer } from "./support/ssh-test-server";
import { waitUntil } from "./support/wait-until";

const KEY_PASSPHRASE = "key-passphrase";
const plainKey = utils.generateKeyPairSync("ecdsa", { bits: 256 });
const encryptedKey = utils.generateKeyPairSync("ecdsa", {
  bits: 256,
  passphrase: KEY_PASSPHRASE,
  cipher: "aes256-ctr",
  rounds: 4,
});

let keyDirectory: string;
let echoServer: net.Server;
let sshServer: SshTestServer;
let tunnelToClose: SshTunnel | undefined;

function startEchoServer(): Promise<net.Server> {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.on("error", () => socket.destroy());
      socket.pipe(socket);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function portOf(server: net.Server): number {
  return (server.address() as net.AddressInfo).port;
}

function passwordOptions(overrides: Partial<SshTunnelOptions> = {}): SshTunnelOptions {
  return {
    sshHost: sshServer.host,
    sshPort: sshServer.port,
    sshUser: SSH_USER,
    password: SSH_PASSWORD,
    targetHost: "127.0.0.1",
    targetPort: portOf(echoServer),
    ...overrides,
  };
}

function privateKeyOptions(privateKey: string, overrides: Partial<SshTunnelOptions> = {}): SshTunnelOptions {
  const privateKeyPath = path.join(keyDirectory, "id_test");
  writeFileSync(privateKeyPath, privateKey);
  return passwordOptions({ password: undefined, privateKeyPath, ...overrides });
}

function sendAndReceiveEcho({ localHost, localPort }: SshTunnel, message: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(localPort, localHost, () => socket.write(message));
    socket.once("data", (data) => {
      socket.destroy();
      resolve(data.toString());
    });
    socket.once("error", reject);
    socket.once("close", () => reject(new Error("Connection closed without a reply")));
  });
}

async function openTunnel(options: SshTunnelOptions): Promise<SshTunnel> {
  tunnelToClose = await openSshTunnel(options);
  return tunnelToClose;
}

beforeEach(async () => {
  jest.spyOn(process.stderr, "write").mockReturnValue(true);
  keyDirectory = mkdtempSync(path.join(tmpdir(), "ssh-tunnel-test-"));
  echoServer = await startEchoServer();
});

afterEach(async () => {
  await tunnelToClose?.close();
  tunnelToClose = undefined;
  await sshServer.close();
  await new Promise((resolve) => echoServer.close(resolve));
  rmSync(keyDirectory, { recursive: true });
  jest.restoreAllMocks();
});

describe("authentication", () => {
  test("forwards data using a password", async () => {
    sshServer = await startSshTestServer();
    const tunnel = await openTunnel(passwordOptions());

    await expect(sendAndReceiveEcho(tunnel, "hello")).resolves.toBe("hello");
  });

  test("forwards data using a private key", async () => {
    sshServer = await startSshTestServer(plainKey.public);
    const tunnel = await openTunnel(privateKeyOptions(plainKey.private));

    await expect(sendAndReceiveEcho(tunnel, "hello")).resolves.toBe("hello");
  });

  test("forwards data using a private key protected by a passphrase", async () => {
    sshServer = await startSshTestServer(encryptedKey.public);
    const tunnel = await openTunnel(privateKeyOptions(encryptedKey.private, { passphrase: KEY_PASSPHRASE }));

    await expect(sendAndReceiveEcho(tunnel, "hello")).resolves.toBe("hello");
  });

  test("rejects a wrong passphrase", async () => {
    sshServer = await startSshTestServer(encryptedKey.public);

    await expect(openTunnel(privateKeyOptions(encryptedKey.private, { passphrase: "wrong" }))).rejects.toThrow();
  });

  test("rejects a key the server does not authorize", async () => {
    sshServer = await startSshTestServer(encryptedKey.public);

    await expect(openTunnel(privateKeyOptions(plainKey.private))).rejects.toThrow(/authentication methods failed/);
  });

  test("rejects a wrong password", async () => {
    sshServer = await startSshTestServer();

    await expect(openTunnel(passwordOptions({ password: "wrong" }))).rejects.toThrow(
      /authentication methods failed/
    );
  });

  test("requires a private key or a password", async () => {
    sshServer = await startSshTestServer();

    await expect(openTunnel(passwordOptions({ password: undefined }))).rejects.toThrow(
      "SSH tunnel requires SSH_PRIVATE_KEY_PATH or SSH_PASSWORD."
    );
  });
});

describe("host fingerprint", () => {
  test("accepts the expected host key", async () => {
    sshServer = await startSshTestServer();
    const tunnel = await openTunnel(passwordOptions({ expectedHostFingerprint: sshServer.hostFingerprint }));

    await expect(sendAndReceiveEcho(tunnel, "hello")).resolves.toBe("hello");
  });

  test("refuses another host key before sending credentials", async () => {
    sshServer = await startSshTestServer();

    await expect(openTunnel(passwordOptions({ expectedHostFingerprint: "SHA256:other" }))).rejects.toThrow(
      /verification failed/i
    );
    expect(sshServer.acceptedLogins()).toBe(0);
  });
});

describe("lifecycle", () => {
  test("shares one SSH session between simultaneous connections", async () => {
    sshServer = await startSshTestServer();
    const tunnel = await openTunnel(passwordOptions());
    const messages = ["a", "b", "c", "d", "e"];

    await expect(Promise.all(messages.map((message) => sendAndReceiveEcho(tunnel, message)))).resolves.toEqual(
      messages
    );
    expect(sshServer.acceptedLogins()).toBe(1);
  });

  test("opens a new SSH session after the previous one drops", async () => {
    sshServer = await startSshTestServer();
    const tunnel = await openTunnel(passwordOptions());
    await sshServer.dropAllSessions();

    await waitUntil(() =>
      sendAndReceiveEcho(tunnel, "hello").then(
        () => true,
        () => false
      )
    );
    expect(sshServer.acceptedLogins()).toBe(2);
  });

  test("keeps the new SSH session when the failed one closes late", async () => {
    sshServer = await startSshTestServer();
    const connect = jest.spyOn(Client.prototype, "connect");
    const tunnel = await openTunnel(passwordOptions());
    const failedClient = connect.mock.contexts[0] as Client;

    failedClient.emit("error", new Error("Keepalive timeout"));
    await expect(sendAndReceiveEcho(tunnel, "before close")).resolves.toBe("before close");
    const failedClientClosed = new Promise<void>((resolve) => failedClient.once("close", () => resolve()));
    failedClient.end();
    await failedClientClosed;

    await expect(sendAndReceiveEcho(tunnel, "after close")).resolves.toBe("after close");
    expect(sshServer.acceptedLogins()).toBe(2);
  });

  test("closes only the local connection when the target is unreachable", async () => {
    sshServer = await startSshTestServer();
    const stoppedServer = await startEchoServer();
    const unreachablePort = portOf(stoppedServer);
    await new Promise((resolve) => stoppedServer.close(resolve));
    const tunnel = await openTunnel(passwordOptions({ targetPort: unreachablePort }));

    await expect(sendAndReceiveEcho(tunnel, "hello")).rejects.toThrow();
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining("SSH forward error"));
    expect(sshServer.openSessions()).toBe(1);
  });

  test("close stops the local listener and ends the SSH session", async () => {
    sshServer = await startSshTestServer();
    const closedTunnel = await openSshTunnel(passwordOptions());
    await closedTunnel.close();

    await waitUntil(() => sshServer.openSessions() === 0);
    await expect(sendAndReceiveEcho(closedTunnel, "hello")).rejects.toThrow(/ECONNREFUSED/);
  });
});
