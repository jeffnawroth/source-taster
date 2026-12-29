// SPDX-License-Identifier: AGPL-3.0-or-later
// #463: the CI-only override for the synthetic Check and the sign-in with
// captured mail, read as committed. The live checks run in the
// `single-host-stack` CI job; these need no Docker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const read = async (...path) =>
  parse(await readFile(join(root, ...path), "utf8"), { merge: true });
const production = await read("deploy", "single-host", "compose.yaml");
const override = await read(
  "apps",
  "server",
  "test",
  "single-host",
  "checks.compose.yaml",
);
const workflow = await read(".github", "workflows", "ci.yml");
const digestPinned = /^[a-z0-9./-]+:[\w.-]+@sha256:[a-f0-9]{64}$/;

test("the production stack has no mail capture and no service stand-in", () => {
  assert.deepEqual(
    Object.keys(production.services).filter((name) =>
      ["mail", "service"].includes(name),
    ),
    [],
  );
  assert.doesNotMatch(
    JSON.stringify(production),
    /mailpit|stand-in|NODE_EXTRA_CA_CERTS/i,
  );
});

test("the checks override pins its mail capture by digest and builds nothing", () => {
  assert.match(override.services.mail.image, /^axllent\/mailpit:/);
  assert.match(override.services.mail.image, digestPinned);
  for (const [name, service] of Object.entries(override.services))
    assert.ok(!("build" in service), `${name} builds nothing`);
  // The stand-in runs the app image of the commit under test.
  assert.equal(override.services.service.image, "${SOURCE_TASTER_APP_IMAGE:?}");
});

test("the checks override adds only trust in the stand-in to web and worker", () => {
  const added = Object.keys(override.services).filter(
    (name) => name in production.services,
  );
  assert.deepEqual(added.sort(), ["proxy", "web", "worker"]);
  for (const name of ["web", "worker"]) {
    const service = override.services[name];
    assert.deepEqual(Object.keys(service).sort(), [
      "depends_on",
      "environment",
      "volumes",
    ]);
    assert.deepEqual(service.environment, {
      NODE_EXTRA_CA_CERTS: "/run/stand-in/service.crt",
    });
    assert.deepEqual(service.volumes, ["stand-in-ca:/run/stand-in:ro"]);
  }
});

test("the checks override only moves the proxy's production ports to loopback", () => {
  assert.deepEqual(Object.keys(override.services.proxy), ["ports"]);
  assert.deepEqual(
    override.services.proxy.ports,
    production.services.proxy.ports.map((port) => `127.0.0.1:${port}`),
  );
});

test("the stand-in and the capture publish on loopback only", () => {
  for (const name of ["service", "mail"])
    for (const port of override.services[name].ports ?? [])
      assert.match(port, /^127\.0\.0\.1:/, `${name} ${port}`);
});

test("the stand-in answers at the service origin the stack is configured with", () => {
  const { aliases } = override.services.service.networks.egress;
  assert.deepEqual(aliases, ["service.example.invalid"]);
  assert.equal(
    override.services.service.environment.SERVICE_ISSUER,
    "https://service.example.invalid",
  );
});

test("CI runs the operational checks against the stack, which always loads the checks override", async () => {
  const job = workflow.jobs["single-host-stack"];
  const step = job.steps.find((s) =>
    /node --test apps\/server\/test\/single-host\/stack\.test\.mjs/.test(
      s.run ?? "",
    ),
  );
  assert.ok(step, "stack test step");
  assert.ok(!step["continue-on-error"], "a failed check fails the job");
  // The stand-in also answers the abuse entrance of every /v1 request (#473),
  // so the override is not optional and needs no environment variable.
  const stack = await readFile(
    join(root, "apps", "server", "test", "single-host", "stack.test.mjs"),
    "utf8",
  );
  assert.match(stack, /function compose\([^]*?\[\s*checksOverride,/);
  const checks = await readFile(
    join(
      root,
      "apps",
      "server",
      "test",
      "single-host",
      "operational-checks.mjs",
    ),
    "utf8",
  );
  assert.doesNotMatch(checks, /skip/);
});

test("the stand-in's origin budget leaves room for the test host's own requests", () => {
  // docs/implementation/463-stack-operational-checks.md counts them (nine);
  // #473 exhausts the budget of fresh client addresses only.
  const limit = Number(
    override.services.service.environment.STAND_IN_ORIGIN_LIMIT,
  );
  assert.ok(Number.isInteger(limit) && limit >= 12, `origin limit ${limit}`);
});
