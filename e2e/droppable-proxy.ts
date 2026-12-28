import net from "node:net";
import type { AddressInfo } from "node:net";

export type DroppableProxy = {
  url: string;
  /** Cuts every open connection and refuses new ones, as a stopping container does. */
  drop: () => Promise<void>;
  restore: () => Promise<void>;
};

/** A TCP proxy in front of the shared server, so one test can lose its connection alone. */
export async function startDroppableProxy(upstream: string): Promise<DroppableProxy> {
  const { hostname, port: upstreamPort } = new URL(upstream);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    const remote = net.connect(Number(upstreamPort), hostname);
    for (const socket of [client, remote]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => {
        sockets.delete(socket);
        client.destroy();
        remote.destroy();
      });
    }
    client.pipe(remote).pipe(client);
  });

  const listen = (port: number) =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

  await listen(0);
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    drop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
    restore: () => listen(port),
  };
}
