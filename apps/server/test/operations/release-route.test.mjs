// SPDX-License-Identifier: AGPL-3.0-or-later
// The deploy route to port 22 (#477). The Hetzner API is a recording stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import {
  answers,
  close,
  open,
  patiently,
  ROUTE,
} from "../../../../deploy/single-host/release-route.mjs";
import {
  firewallRules,
  NAME,
} from "../../../../scripts/owner-setup/hetzner.mjs";

const host = "192.0.2.10";
const runner = "198.51.100.7";

function project({ ip = host, firewalls = [] } = {}) {
  const servers = [{ id: 1, name: NAME, public_net: { ipv4: { ip } } }];
  async function api(method, path, body) {
    const url = new URL(path, "https://api.example.org");
    const name = url.searchParams.get("name");
    if (method === "GET") {
      const list = url.pathname.slice(1);
      return {
        [list]: { servers, firewalls }[list].filter((x) => x.name === name),
      };
    }
    const attached = (body.apply_to ?? []).map((to) => ({
      type: to.type,
      server: to.server,
    }));
    if (path === "/firewalls") {
      const firewall = {
        id: firewalls.length + 10,
        name: body.name,
        rules: body.rules,
        applied_to: attached,
      };
      firewalls.push(firewall);
      return { firewall };
    }
    const [, id, action] =
      /^\/firewalls\/(\d+)\/actions\/(\w+)$/.exec(path) ?? assert.fail(path);
    const firewall = firewalls.find((x) => x.id === Number(id));
    if (action === "set_rules") firewall.rules = body.rules;
    else if (action === "apply_to_resources")
      firewall.applied_to.push(...attached);
    else assert.fail(path);
    return { actions: [] };
  }
  return { api, firewalls };
}
const operator = () => ({
  id: 1,
  name: NAME,
  rules: firewallRules("203.0.113.5"),
  applied_to: [{ type: "server", server: { id: 1 } }],
});

test("the route admits one address to port 22 and never touches the Operator's firewall", async () => {
  const { api, firewalls } = project({ firewalls: [operator()] });
  await close(api);
  assert.equal(firewalls.length, 1);

  // The second run finds the rule of a job that was killed before it closed.
  for (const address of ["198.51.100.99", runner]) {
    await open(api, host, address);
    assert.equal(firewalls.length, 2);
    const route = firewalls[1];
    assert.equal(route.name, ROUTE);
    assert.deepEqual(route.applied_to, operator().applied_to);
    assert.deepEqual(
      route.rules.map(({ direction, protocol, port, source_ips }) => ({
        direction,
        protocol,
        port,
        source_ips,
      })),
      [
        {
          direction: "in",
          protocol: "tcp",
          port: "22",
          source_ips: [`${address}/32`],
        },
      ],
    );
  }
  await close(api);
  assert.deepEqual(firewalls[1].rules, []);
  assert.deepEqual(firewalls[0], operator());
});

test("a route that lost its server is attached again", async () => {
  const { api, firewalls } = project({
    firewalls: [{ id: 2, name: ROUTE, rules: [], applied_to: [] }],
  });
  await open(api, "preview.example.org", runner);
  assert.equal(firewalls[0].applied_to[0].server.id, 1);
  assert.equal(firewalls[0].rules.length, 1);
});

test("nothing opens for an unknown address or a server of another project", async () => {
  for (const address of [undefined, "", "2001:db8::1", "0.0.0.0/0"]) {
    const { api, firewalls } = project();
    await assert.rejects(open(api, host, address), /address/);
    assert.deepEqual(firewalls, []);
  }
  const { api, firewalls } = project({ ip: "192.0.2.99" });
  await assert.rejects(open(api, host, runner), /project/);
  assert.deepEqual(firewalls, []);
});

test("a busy project is asked again, and any other refusal ends at once", async () => {
  const { api, firewalls } = project({ firewalls: [operator()] });
  // Hetzner refuses a change while an earlier one of the same firewall runs.
  let refusals = 0;
  const refusing = (code, times) => async (method, path, body) => {
    if (method === "POST" && refusals < times) {
      refusals += 1;
      throw Object.assign(Error(`Hetzner refused: ${code}`), { code });
    }
    return api(method, path, body);
  };
  await patiently(() => open(refusing("conflict", 3), host, runner), 0);
  assert.equal(firewalls.length, 2);
  assert.deepEqual(firewalls[1].rules[0].source_ips, [`${runner}/32`]);
  refusals = 0;
  await patiently(() => close(refusing("locked", 3)), 0);
  assert.deepEqual(firewalls[1].rules, []);

  for (const [code, attempts] of [
    ["conflict", 5],
    ["forbidden", 1],
  ]) {
    refusals = 0;
    await assert.rejects(
      patiently(() => close(refusing(code, Infinity)), 0),
      { code },
    );
    assert.equal(refusals, attempts, code);
  }
});

test("an answering port is told apart from a closed one", async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  assert.equal(await answers("127.0.0.1", port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await answers("127.0.0.1", port), false);
});
