// SPDX-License-Identifier: AGPL-3.0-or-later
// #473: the proxied listener takes the socket peer from a PROXY protocol v2
// header only, never from an HTTP header. Raw sockets drive it like Caddy does.
import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createAdaptorServer } from "@hono/node-server";
import type { HttpBindings } from "@hono/node-server";
import { Hono } from "hono";
import { listenProxied } from "../src/http/proxy-peer.ts";

const signature = Buffer.from("0d0a0d0a000d0a515549540a", "hex");
function header(
  family: number,
  address: number[],
  options: { command?: number; tlv?: Buffer } = {},
) {
  const tlv = options.tlv ?? Buffer.alloc(0);
  const body = Buffer.from(address);
  const fixed = Buffer.alloc(4);
  fixed[0] = options.command ?? 0x21;
  fixed[1] = family;
  fixed.writeUInt16BE(body.length + tlv.length, 2);
  return Buffer.concat([signature, fixed, body, tlv]);
}
// 203.0.113.7:50000 -> 0.0.0.0:0
const v4 = header(0x11, [203, 0, 113, 7, 0, 0, 0, 0, 0xc3, 0x50, 0, 0]);
// 2001:db8::1:2 port 443 -> :: port 0
const v6 = header(0x21, [
  0x20,
  0x01,
  0x0d,
  0xb8,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  0,
  2,
  ...Array<number>(16).fill(0),
  0x01,
  0xbb,
  0,
  0,
]);
// IPv4-mapped IPv6 ::ffff:198.51.100.9
const mapped = header(0x21, [
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0xff,
  0xff,
  198,
  51,
  100,
  9,
  ...Array<number>(16).fill(0),
  0,
  80,
  0,
  0,
]);
const request = (extra = "") =>
  Buffer.from(
    `GET /peer HTTP/1.1\r\nhost: localhost\r\n${extra}connection: close\r\n\r\n`,
  );

let dir: string;
let path: string;
let close: () => Promise<void>;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "st473-"));
  path = join(dir, "web.sock");
  const app = new Hono<{ Bindings: HttpBindings }>();
  // The same expression the abuse entrance reads in src/http/app.ts.
  app.get("/peer", (c) =>
    c.json({
      address: c.env.incoming.socket.remoteAddress,
      family: c.env.incoming.socket.remoteFamily,
      port: c.env.incoming.socket.remotePort,
    }),
  );
  const server = createAdaptorServer({ fetch: app.fetch });
  const listener = await listenProxied(server, path, { headerTimeoutMs: 300 });
  close = () => new Promise((resolve) => listener.close(() => resolve()));
});
after(async () => {
  await close();
  await rm(dir, { recursive: true, force: true });
});

/** Writes the chunks in order and returns everything the server sent until it closed. */
function exchange(chunks: Buffer[], gapMs = 20): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket: Socket = connect(path);
    let received = "";
    socket.setEncoding("utf8");
    socket.on("data", (data: string) => (received += data));
    socket.on("error", reject);
    socket.on("close", () => resolve(received));
    socket.on("connect", () => {
      void (async () => {
        for (const chunk of chunks) {
          if (socket.destroyed) return;
          socket.write(chunk);
          await new Promise((r) => setTimeout(r, gapMs));
        }
      })();
    });
  });
}
function peer(response: string) {
  assert.match(response, /^HTTP\/1\.1 200 /, response);
  return JSON.parse(response.slice(response.indexOf("\r\n\r\n") + 4)) as {
    address: string;
    family: string;
    port: number;
  };
}

test("an IPv4 PROXY v2 source becomes the socket peer", async () => {
  assert.deepEqual(peer(await exchange([Buffer.concat([v4, request()])])), {
    address: "203.0.113.7",
    family: "IPv4",
    port: 50000,
  });
});

test("an IPv6 PROXY v2 source becomes the socket peer", async () => {
  const { address, family, port } = peer(
    await exchange([Buffer.concat([v6, request()])]),
  );
  assert.equal(address, "2001:db8::1:2");
  assert.equal(family, "IPv6");
  assert.equal(port, 443);
});

test("an IPv4-mapped IPv6 source is reported as IPv4, so it gets an IPv4 prefix", async () => {
  assert.equal(
    peer(await exchange([Buffer.concat([mapped, request()])])).address,
    "198.51.100.9",
  );
});

test("forwarding headers never change the peer", async () => {
  const forged =
    "x-forwarded-for: 192.0.2.1\r\nforwarded: for=192.0.2.1\r\nx-real-ip: 192.0.2.1\r\n";
  assert.equal(
    peer(await exchange([Buffer.concat([v4, request(forged)])])).address,
    "203.0.113.7",
  );
});

test("a header split across packets and a request in a later packet are accepted", async () => {
  const response = await exchange([
    v4.subarray(0, 5),
    v4.subarray(5, 15),
    v4.subarray(15),
    request(),
  ]);
  assert.equal(peer(response).address, "203.0.113.7");
});

test("TLVs after the addresses are skipped", async () => {
  const withTlv = header(0x11, [203, 0, 113, 8, 0, 0, 0, 0, 0, 1, 0, 0], {
    tlv: Buffer.from([0x04, 0x00, 0x02, 0xab, 0xcd]),
  });
  assert.equal(
    peer(await exchange([Buffer.concat([withTlv, request()])])).address,
    "203.0.113.8",
  );
});

test("every request on a kept-alive connection keeps the PROXY peer", async () => {
  const keep = Buffer.from(
    "GET /peer HTTP/1.1\r\nhost: localhost\r\nx-forwarded-for: 192.0.2.1\r\n\r\n",
  );
  const response = await exchange([Buffer.concat([v4, keep]), request()]);
  const bodies = [...response.matchAll(/\{"address":"([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(bodies, ["203.0.113.7", "203.0.113.7"]);
});

for (const [name, chunks] of [
  ["a plain HTTP request without a header", [request()]],
  [
    "a forged forwarding header without a PROXY header",
    [request("x-forwarded-for: 203.0.113.7\r\n")],
  ],
  [
    "a PROXY v1 header",
    [Buffer.from("PROXY TCP4 203.0.113.7 0.0.0.0 1 2\r\n"), request()],
  ],
  [
    "the LOCAL command",
    [
      Buffer.concat([
        header(0x11, Array<number>(12).fill(0), { command: 0x20 }),
        request(),
      ]),
    ],
  ],
  [
    "an unknown version",
    [
      Buffer.concat([
        header(0x11, Array<number>(12).fill(0), { command: 0x11 }),
        request(),
      ]),
    ],
  ],
  [
    "a UDP source",
    [
      Buffer.concat([
        header(0x12, [203, 0, 113, 7, 0, 0, 0, 0, 0, 1, 0, 0]),
        request(),
      ]),
    ],
  ],
  ["an unspecified family", [Buffer.concat([header(0x00, []), request()])]],
  [
    "a Unix socket source",
    [Buffer.concat([header(0x31, Array<number>(216).fill(0)), request()])],
  ],
  [
    "an address block shorter than its family",
    [Buffer.concat([header(0x11, [203, 0, 113, 7]), request()])],
  ],
  [
    "an oversized header",
    [
      Buffer.concat([
        header(0x11, [203, 0, 113, 7, 0, 0, 0, 0, 0, 1, 0, 0], {
          tlv: Buffer.alloc(4096),
        }),
        request(),
      ]),
    ],
  ],
] as const)
  test(`${name} is closed without a response`, async () => {
    assert.equal(await exchange([...chunks]), "");
  });

test("a connection that sends no complete header in time is closed", async () => {
  const started = Date.now();
  assert.equal(await exchange([v4.subarray(0, 10)]), "");
  assert.ok(Date.now() - started < 2000);
});

test("the socket is reachable by any local user, so a proxy without DAC_OVERRIDE can connect", async () => {
  assert.equal((await stat(path)).mode & 0o006, 0o006);
});

test("a stale socket from an earlier run is replaced, but no other file", async () => {
  const stale = join(dir, "stale.sock");
  const server = createAdaptorServer({ fetch: () => new Response("ok") });
  // A killed process leaves its socket file behind; a still-bound one is the
  // closest stand-in, since a clean close removes the file.
  const first = await listenProxied(server, stale);
  const second = await listenProxied(server, stale);
  second.close();
  first.close();
  await writeFile(join(dir, "placeholder"), "");
  await assert.rejects(
    listenProxied(server, join(dir, "placeholder")),
    /not a socket/,
  );
});

test("the proxied ingress is configured by an absolute socket path, and is off by default", async () => {
  const { loadConfig } = await import("../src/config.ts");
  const standalone = {
    SOURCE_TASTER_MODE: "standalone",
    DATABASE_URL: "postgres://user:pass@127.0.0.1:1/db",
  };
  assert.equal(loadConfig(standalone).proxySocket, undefined);
  assert.equal(
    loadConfig({
      ...standalone,
      SOURCE_TASTER_PROXY_SOCKET: "/run/source-taster/edge/web.sock",
    }).proxySocket,
    "/run/source-taster/edge/web.sock",
  );
  assert.throws(
    () => loadConfig({ ...standalone, SOURCE_TASTER_PROXY_SOCKET: "web.sock" }),
    /Proxied ingress socket must be an absolute path\./,
  );
});
