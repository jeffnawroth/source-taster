#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Owner wizard helper (#258): orders the preview server through the Hetzner
// Cloud API. HCLOUD_TOKEN arrives in the environment, never in argv.
//
//   node hetzner.mjs plan     prints TYPE, PRICE_GROSS and LOCATION; changes nothing
//                             SOLD_OUT lists type@location pairs to leave out
//   node hetzner.mjs create   SSH key, firewall and server; safe to repeat
//                             exit 3: this type is sold out, ask plan again
//   node hetzner.mjs firewall applies SSH_SOURCE_IP to an existing firewall
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const NAME = "source-taster-preview";
const LOCATIONS = ["nbg1", "fsn1"]; // Nuremberg and Falkenstein, both Germany
const TYPES = ["cx23", "cx33"]; // x86-64, cheapest first, both inside the €20 ceiling
export const ipv4 =
  /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;

export function client(token, base = "https://api.hetzner.cloud/v1") {
  return async (method, path, body) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(
        Error(
          `Hetzner refused ${method} ${path}: ${data.error?.code ?? response.status} ${data.error?.message ?? ""}`,
        ),
        { code: data.error?.code },
      );
    return data;
  };
}

const rule = (port, source, description) => ({
  direction: "in",
  protocol: "tcp",
  port,
  source_ips: [source],
  description,
});
/** SSH from exactly one IPv4 address. */
export const sshRule = (address, description) =>
  rule("22", `${address}/32`, description);

/** SSH only from the Operator, web ports from any IPv4. No IPv6 until #476. */
export function firewallRules(operatorIp) {
  if (!ipv4.test(operatorIp ?? ""))
    throw Error("SSH_SOURCE_IP must be one IPv4 address");
  return [
    sshRule(operatorIp, "SSH: Operator"),
    rule("80", "0.0.0.0/0", "HTTP"),
    rule("443", "0.0.0.0/0", "HTTPS"),
  ];
}

export async function plan(api, soldOut = []) {
  for (const name of TYPES) {
    const [type] = (await api("GET", `/server_types?name=${name}`))
      .server_types;
    if (type?.architecture !== "x86") continue;
    for (const location of LOCATIONS) {
      const place = type.locations?.find((l) => l.name === location);
      const price = type.prices?.find((p) => p.location === location);
      if (!place?.available || !price) continue;
      if (soldOut.includes(`${name}@${location}`)) continue;
      return { type: name, location, gross: Number(price.price_monthly.gross) };
    }
  }
  throw Error(
    `neither ${TYPES.join(" nor ")} is available in Germany right now; try again later`,
  );
}

async function applyFirewall(api, operatorIp) {
  const rules = firewallRules(operatorIp);
  const [found] = (await api("GET", `/firewalls?name=${NAME}`)).firewalls;
  if (!found)
    return (await api("POST", "/firewalls", { name: NAME, rules })).firewall.id;
  await api("POST", `/firewalls/${found.id}/actions/set_rules`, { rules });
  return found.id;
}

export async function create(
  api,
  { type, location, operatorKey, hostKey, operatorIp },
) {
  const firewall = await applyFirewall(api, operatorIp);
  const body = operatorKey.trim().split(" ").slice(0, 2).join(" ");
  const keys = (await api("GET", "/ssh_keys?per_page=50")).ssh_keys;
  const key =
    keys.find((k) => k.public_key.startsWith(body)) ??
    (
      await api("POST", "/ssh_keys", {
        name: `${NAME}-operator`,
        public_key: body,
      })
    ).ssh_key;
  let [server] = (await api("GET", `/servers?name=${NAME}`)).servers;
  const created = !server;
  if (!server) {
    // A key generated on this Mac authenticates the very first login. The
    // bootstrap script replaces it, because user data stays readable on the host.
    const indent = (text) => text.trim().replaceAll("\n", "\n    ");
    server = (
      await api("POST", "/servers", {
        name: NAME,
        server_type: type,
        location,
        image: "ubuntu-24.04",
        ssh_keys: [key.id],
        firewalls: [{ firewall }],
        public_net: { enable_ipv4: true, enable_ipv6: false },
        start_after_create: true,
        user_data: `#cloud-config\nssh_deletekeys: true\nssh_keys:\n  ed25519_private: |\n    ${indent(hostKey.private)}\n  ed25519_public: ${hostKey.public.trim()}\n`,
      })
    ).server;
  }
  if (server.backup_window)
    throw Error(
      "provider backups are on for this server; switch them off first",
    );
  return {
    created,
    ip: server.public_net.ipv4.ip,
    type: server.server_type.name,
  };
}

async function main([command]) {
  const env = process.env;
  if (!env.HCLOUD_TOKEN) throw Error("HCLOUD_TOKEN is missing");
  const api = client(env.HCLOUD_TOKEN);
  if (command === "plan") {
    const { type, location, gross } = await plan(api, env.SOLD_OUT?.split(" "));
    console.log(
      `TYPE=${type}\nPRICE_GROSS=${gross.toFixed(2)}\nLOCATION=${location}`,
    );
  } else if (command === "create") {
    const read = (file) => readFileSync(file, "utf8");
    const result = await create(api, {
      type: env.SERVER_TYPE,
      location: env.SERVER_LOCATION,
      operatorIp: env.SSH_SOURCE_IP,
      operatorKey: read(env.OPERATOR_KEY_FILE),
      hostKey: {
        private: read(env.HOST_KEY_FILE),
        public: read(`${env.HOST_KEY_FILE}.pub`),
      },
    });
    console.log(
      `CREATED=${result.created}\nHOST_IP=${result.ip}\nTYPE=${result.type}`,
    );
  } else if (command === "firewall") {
    await applyFirewall(api, env.SSH_SOURCE_IP);
  } else throw Error("usage: hetzner.mjs plan|create|firewall");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = ["resource_unavailable", "placement_error"].includes(
      error.code,
    )
      ? 3
      : 1;
  });
