// The port of the app's own web server: the one chosen in Settings → Desktop,
// so that a phone can be given an address that stays, else any free one.
// No Electron imports, like assistant.ts.

import net from "node:net";

/** Chromium opens no page on these (`ERR_UNSAFE_PORT`): the window would stay
 *  empty, settings included. Those of its list from 1024 up. */
const BLOCKED = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** `port` itself when it can be taken on loopback, or any free one for 0. */
function probe(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(port, "127.0.0.1", () => {
      const taken = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(taken));
    });
  });
}

/** Never fails because of the chosen port: the app must open anyway, and the
 *  settings say which port it has. */
export async function pickPort(chosen: unknown): Promise<number> {
  if (chosen === undefined || chosen === null) return probe(0);
  if (typeof chosen !== "number" || !Number.isInteger(chosen) || chosen < 1024 || chosen > 65535 || BLOCKED.has(chosen)) {
    console.warn(`[desktop] desktopPort ${chosen} cannot be used: taking a free port`);
    return probe(0);
  }
  // The server of an app closed a moment ago may still hold it.
  for (let tries = 0; tries < 5; tries++) {
    try {
      return await probe(chosen);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  console.warn(`[desktop] port ${chosen} is taken by another program: taking a free one`);
  return probe(0);
}
