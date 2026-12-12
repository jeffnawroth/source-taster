// SPDX-License-Identifier: AGPL-3.0-or-later
// Proxied ingress (#473). Behind the single-host TLS proxy every TCP peer of
// web would be the proxy. The proxy instead reaches web over a Unix socket that
// only it can open and starts each connection with a PROXY protocol v2 header
// carrying the client address it accepted. That address becomes the socket
// peer the abuse entrance reads. No HTTP header ever selects it.
import { lstat, rm } from "node:fs/promises";
import type { EventEmitter } from "node:events";
import { createServer, type Server, type Socket } from "node:net";

const signature = Buffer.from("0d0a0d0a000d0a515549540a", "hex");
/** Fixed part: signature, version/command, family/transport, length. */
const fixedLength = 16;
/** Addresses plus room for TLVs; the proxy sends none, so this is generous. */
const maxBodyLength = 512;

interface Peer {
  address: string;
  family: "IPv4" | "IPv6";
  port: number;
}

class Refused extends Error {}

/** Returns the peer and header length, `undefined` while incomplete, and
 * throws `Refused` for anything but a v2 PROXY command over TCP/IPv4 or IPv6. */
function parse(buffer: Buffer): { peer: Peer; length: number } | undefined {
  const known = Math.min(buffer.length, signature.length);
  if (!buffer.subarray(0, known).equals(signature.subarray(0, known)))
    throw new Refused();
  if (buffer.length < fixedLength) return undefined;
  // Version 2, command PROXY. LOCAL would leave the peer to the Unix socket,
  // which has no address, so it is refused rather than failing later.
  if (buffer[12] !== 0x21) throw new Refused();
  const family = buffer[13];
  const addressLength = family === 0x11 ? 12 : family === 0x21 ? 36 : 0;
  if (!addressLength) throw new Refused();
  const bodyLength = buffer.readUInt16BE(14);
  if (bodyLength < addressLength || bodyLength > maxBodyLength)
    throw new Refused();
  if (buffer.length < fixedLength + bodyLength) return undefined;
  const body = buffer.subarray(fixedLength);
  if (family === 0x11)
    return {
      peer: {
        address: [...body.subarray(0, 4)].join("."),
        family: "IPv4",
        port: body.readUInt16BE(8),
      },
      length: fixedLength + bodyLength,
    };
  const source = body.subarray(0, 16);
  const port = body.readUInt16BE(32);
  // An IPv4 client seen through an IPv6 socket keeps its IPv4 prefix budget.
  if (
    source.subarray(0, 10).every((b) => b === 0) &&
    source[10] === 0xff &&
    source[11] === 0xff
  )
    return {
      peer: {
        address: [...source.subarray(12)].join("."),
        family: "IPv4",
        port,
      },
      length: fixedLength + bodyLength,
    };
  const groups = Array.from({ length: 8 }, (_, i) =>
    source.readUInt16BE(i * 2).toString(16),
  );
  return {
    peer: {
      // WHATWG serialisation gives the canonical compressed form.
      address: new URL(`http://[${groups.join(":")}]/`).hostname.slice(1, -1),
      family: "IPv6",
      port,
    },
    length: fixedLength + bodyLength,
  };
}

/**
 * Listens on the Unix socket `path` and hands each connection to `server` once
 * it has sent a valid PROXY v2 header, with the header's source as the socket
 * peer (`remoteAddress`, `remoteFamily`, `remotePort`). A connection without
 * one, with any other header, or without a complete header within
 * `headerTimeoutMs` is closed without a response. A socket file left by an
 * earlier run is replaced; any other file at `path` is refused.
 */
export async function listenProxied(
  /** The HTTP server; it receives each accepted socket as a `connection`. */
  server: EventEmitter,
  path: string,
  options: { headerTimeoutMs?: number } = {},
): Promise<Server> {
  const headerTimeoutMs = options.headerTimeoutMs ?? 5000;
  const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing && !existing.isSocket())
    throw new Error(`Proxied ingress path is not a socket: ${path}`);
  if (existing) await rm(path);

  const listener = createServer((socket: Socket) => {
    let buffered = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(), headerTimeoutMs);
    const done = () => {
      clearTimeout(timer);
      socket.off("data", onData);
    };
    const onError = () => {
      done();
      socket.destroy();
    };
    function onData(chunk: Buffer) {
      buffered = Buffer.concat([buffered, chunk]);
      let header: ReturnType<typeof parse>;
      try {
        header = parse(buffered);
      } catch {
        onError();
        return;
      }
      if (!header) return;
      done();
      socket.off("error", onError);
      socket.pause();
      for (const [key, value] of [
        ["remoteAddress", header.peer.address],
        ["remoteFamily", header.peer.family],
        ["remotePort", header.peer.port],
      ] as const)
        Object.defineProperty(socket, key, { value, enumerable: true });
      const rest = buffered.subarray(header.length);
      if (rest.length) socket.unshift(rest);
      server.emit("connection", socket);
      socket.resume();
    }
    socket.on("error", onError);
    socket.on("data", onData);
  });
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    // The proxy runs without DAC_OVERRIDE, so the socket must be open to it.
    // Who can reach the socket at all is decided by who mounts its directory.
    listener.listen({ path, readableAll: true, writableAll: true }, () => {
      listener.off("error", reject);
      resolve();
    });
  });
  return listener;
}
