import { createHash } from "node:crypto";
import net from "node:net";
import { type AuthContext, type Connection, Server, utils } from "ssh2";

export const SSH_USER = "tunnel-user";
export const SSH_PASSWORD = "tunnel-password";

export interface SshTestServer {
  host: string;
  port: number;
  hostFingerprint: string;

  acceptedLogins(): number;

  openSessions(): number;

  dropAllSessions(): Promise<void>;

  close(): Promise<void>;
}

function parsePublicKey(publicKey: string) {
  const parsedKey = utils.parseKey(publicKey);
  if (parsedKey instanceof Error) {
    throw parsedKey;
  }
  return parsedKey;
}

function isAuthorized(context: AuthContext, authorizedPublicKey?: string): boolean {
  if (context.username !== SSH_USER) {
    return false;
  }
  if (context.method === "password") {
    return context.password === SSH_PASSWORD;
  }
  if (context.method === "publickey" && authorizedPublicKey) {
    const authorizedKey = parsePublicKey(authorizedPublicKey);
    if (!context.key.data.equals(authorizedKey.getPublicSSH())) {
      return false;
    }
    const isOnlyAskingWhetherKeyIsAcceptable = !context.signature || !context.blob;
    return (
      isOnlyAskingWhetherKeyIsAcceptable ||
      authorizedKey.verify(context.blob!, context.signature!, context.hashAlgo) === true
    );
  }
  return false;
}

function forwardRequestedConnections(connection: Connection): void {
  connection.on("tcpip", (accept, reject, { destIP, destPort }) => {
    const targetSocket = net.connect(destPort, destIP);
    targetSocket.once("error", () => reject());
    targetSocket.once("connect", () => {
      const channel = accept();
      channel.on("error", () => targetSocket.destroy());
      targetSocket.on("error", () => channel.close());
      targetSocket.on("close", () => channel.close());
      channel.on("close", () => targetSocket.destroy());
      channel.pipe(targetSocket).pipe(channel);
    });
  });
}

export async function startSshTestServer(authorizedPublicKey?: string): Promise<SshTestServer> {
  const hostKey = utils.generateKeyPairSync("ecdsa", { bits: 256 });
  const sessions = new Set<Connection>();
  let acceptedLogins = 0;

  const server = new Server({ hostKeys: [hostKey.private] }, (connection) => {
    sessions.add(connection);
    connection
      .on("authentication", (context) =>
        isAuthorized(context, authorizedPublicKey) ? context.accept() : context.reject(["password", "publickey"])
      )
      .on("ready", () => {
        acceptedLogins++;
        forwardRequestedConnections(connection);
      })
      .on("error", () => {
      })
      .on("close", () => sessions.delete(connection));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  async function dropAllSessions(): Promise<void> {
    await Promise.all(
      [...sessions].map(
        (session) =>
          new Promise<void>((resolve) => {
            session.once("close", () => resolve());
            session.end();
          })
      )
    );
  }

  return {
    host: "127.0.0.1",
    port: (server.address() as net.AddressInfo).port,
    hostFingerprint:
      "SHA256:" +
      createHash("sha256")
        .update(parsePublicKey(hostKey.public).getPublicSSH())
        .digest("base64")
        .replace(/=+$/, ""),
    acceptedLogins: () => acceptedLogins,
    openSessions: () => sessions.size,
    dropAllSessions,
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      await dropAllSessions();
      await closed;
    },
  };
}
