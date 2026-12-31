#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// The SSH route from a GitHub-hosted deploy job to the single host (#477).
//
//   node deploy/single-host/release-route.mjs open    lets only this machine reach port 22
//   node deploy/single-host/release-route.mjs close   removes that access again
//   node deploy/single-host/release-route.mjs closed  succeeds if port 22 does not answer
//
// The route is a second Hetzner firewall with at most one rule. The rule of the
// Operator lives in the firewall that scripts/owner-setup/hetzner.mjs manages,
// and nothing here changes it. `open` replaces whatever a stopped job left over.
// HCLOUD_TOKEN and SSH_HOST arrive in the environment, never in argv.
import { connect } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  client,
  ipv4,
  NAME,
  sshRule,
} from "../../scripts/owner-setup/hetzner.mjs";

export const ROUTE = `${NAME}-deploy`;

/** The IPv4 address that the internet sees for this machine. */
async function ownAddress() {
  const response = await fetch("https://1.1.1.1/cdn-cgi/trace", {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  return /^ip=(.*)$/m.exec(await response.text())?.[1];
}

async function find(api) {
  return (await api("GET", `/firewalls?name=${ROUTE}`)).firewalls[0];
}
const setRules = (api, { id }, rules) =>
  api("POST", `/firewalls/${id}/actions/set_rules`, { rules });

export async function open(api, host, address) {
  if (!ipv4.test(address ?? ""))
    throw Error("the address of this machine is unknown");
  const [server] = (await api("GET", `/servers?name=${NAME}`)).servers;
  // A token of another project must not open a different server.
  if (!server || (ipv4.test(host) && server.public_net.ipv4?.ip !== host))
    throw Error("the token does not belong to the project of this host");
  const resources = [{ type: "server", server: { id: server.id } }];
  let firewall = await find(api);
  if (!firewall)
    ({ firewall } = await api("POST", "/firewalls", {
      name: ROUTE,
      rules: [],
      apply_to: resources,
    }));
  else if (!firewall.applied_to.some((to) => to.server?.id === server.id))
    await api("POST", `/firewalls/${firewall.id}/actions/apply_to_resources`, {
      apply_to: resources,
    });
  await setRules(api, firewall, [sshRule(address, "SSH: running deploy job")]);
}

export async function close(api) {
  const firewall = await find(api);
  if (firewall) await setRules(api, firewall, []);
}

const temporary = new Set([
  "conflict",
  "locked",
  "rate_limit_exceeded",
  "service_error",
  "timeout",
  "unavailable",
]);
/** Repeats `open` or `close`, which both may start over, while Hetzner is busy
 * with an earlier change or does not answer. */
export async function patiently(step, pause = 5000) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (error) {
      const passing =
        temporary.has(error.code) ||
        error.name === "TimeoutError" ||
        error.message === "fetch failed";
      if (!passing || attempt === 5) throw error;
      await delay(pause);
    }
  }
}

export function answers(host, port = 22) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const settle = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(5000, () => settle(false));
    socket.once("connect", () => settle(true));
    socket.once("error", () => settle(false));
  });
}

/** A changed rule needs a few seconds to take effect. */
async function wait(host, expected) {
  for (let attempt = 0; attempt < 12; attempt++) {
    if ((await answers(host)) === expected) return;
    await delay(5000);
  }
  throw Error(`port 22 ${expected ? "does not answer" : "still answers"}`);
}

async function main([command]) {
  const { HCLOUD_TOKEN, SSH_HOST } = process.env;
  if (!SSH_HOST) throw Error("SSH_HOST is missing");
  if (command === "closed") return wait(SSH_HOST, false);
  if (!HCLOUD_TOKEN) throw Error("HCLOUD_TOKEN is missing");
  const api = client(HCLOUD_TOKEN);
  if (command === "open") {
    await patiently(async () => open(api, SSH_HOST, await ownAddress()));
    await wait(SSH_HOST, true);
  } else if (command === "close") await patiently(() => close(api));
  else throw Error("usage: release-route.mjs open|close|closed");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
