// The port of the desktop app's own server: chosen once per data folder and kept in port.json.
// The browser keeps what the page saves (theme, language, column widths, …) per address, port included:
// with another port at every start, all of it was lost at every restart.
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

// Below the range systems hand out by themselves (from 32768 on Linux, 49152 on Windows and macOS), so it is seldom taken.
const FROM = 20_000;
const TO = 30_000;

const isFree = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once('error', () => resolve(false)); // in use, or reserved by Windows
  probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => probe.close(() => resolve(true)));
});

/** The first remembered port that is free. When another program has them all, one more is chosen and remembered. 0: let the system choose. */
export async function appPort(dir) {
  const file = path.join(dir, 'port.json');
  let ports = [];
  try { ports = JSON.parse(readFileSync(file, 'utf8')).ports.filter((p) => Number.isInteger(p) && p >= FROM && p < TO); } catch { /* the first start, or damaged */ }
  for (const port of ports) if (await isFree(port)) return port;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const port = randomInt(FROM, TO);
    if (ports.includes(port) || !(await isFree(port))) continue;
    try { writeFileSync(file, JSON.stringify({ ports: [...ports, port] })); } catch { /* not remembered, but the app starts */ }
    return port;
  }
  return 0;
}
