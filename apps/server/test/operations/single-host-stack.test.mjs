// SPDX-License-Identifier: AGPL-3.0-or-later
// #462: the single-host stack definition, read as committed. These checks need
// no Docker; the live stack runs in the `single-host-stack` CI job.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { enabledRoutes, routesWithoutRights } from "../../ops/route-rights.mjs";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const stackDir = join(root, "deploy", "single-host");
const compose = parse(
  await readFile(join(stackDir, "compose.yaml"), "utf8"),
  // Compose resolves YAML merge keys (`<<: *app`).
  { merge: true },
);
const caddyfile = await readFile(join(stackDir, "Caddyfile"), "utf8");
const services = compose.services;
const digestPinned = /^[a-z0-9./-]+:[\w.-]+@sha256:[a-f0-9]{64}$/;
// The two images this repository builds are supplied by identity at start.
const ownImages = new Set([
  "${SOURCE_TASTER_APP_IMAGE:?}",
  "${SOURCE_TASTER_DOCUMENT_IMAGE:?}",
]);
const env = (service) => service.environment ?? {};
const networksOf = (service) =>
  Array.isArray(service.networks)
    ? service.networks
    : Object.keys(service.networks ?? {});

test("the stack runs proxy, web, worker, backup scheduler, migration, PostgreSQL 18 and the extraction control", () => {
  for (const name of [
    "proxy",
    "web",
    "worker",
    "backup",
    "migrate",
    "postgres",
    "docker-api",
  ])
    assert.ok(services[name], name);
  assert.match(services.postgres.image, /^postgres:18[.\w-]*@sha256:/);
});

test("every image is pinned by digest or is one of the two own images, and nothing is built on the host", () => {
  for (const [name, service] of Object.entries(services)) {
    assert.ok(!("build" in service), `${name} builds nothing`);
    assert.ok(
      digestPinned.test(service.image) || ownImages.has(service.image),
      `${name} image ${service.image}`,
    );
    if (ownImages.has(service.image))
      assert.equal(service.pull_policy, "never", `${name} never pulls`);
  }
});

test("only the proxy publishes ports, and only 80 and 443", () => {
  for (const [name, service] of Object.entries(services))
    if (name !== "proxy") assert.ok(!service.ports, `${name} publishes none`);
  assert.deepEqual(services.proxy.ports.map((p) => String(p)).sort(), [
    "443:443",
    "80:80",
  ]);
});

test("PostgreSQL and the Docker control proxy sit on internal networks only", () => {
  for (const name of ["postgres", "docker-api"])
    for (const network of networksOf(services[name]))
      assert.equal(
        compose.networks[network]?.internal,
        true,
        `${name} on ${network}`,
      );
  // Only web reaches the Docker control proxy.
  const control = networksOf(services["docker-api"]);
  for (const [name, service] of Object.entries(services))
    if (!["web", "docker-api"].includes(name))
      assert.ok(
        !networksOf(service).some((n) => control.includes(n)),
        `${name} cannot reach docker-api`,
      );
});

test("only the control proxy mounts the host Docker socket, read-only, and it may only manage containers", () => {
  for (const [name, service] of Object.entries(services)) {
    const mounts = JSON.stringify(service.volumes ?? []);
    if (name === "docker-api")
      assert.ok(
        service.volumes.includes(
          "/var/run/docker.sock:/var/run/docker.sock:ro",
        ),
      );
    else assert.ok(!mounts.includes("docker.sock"), `${name} has no socket`);
  }
  const allowed = env(services["docker-api"]);
  assert.equal(allowed.CONTAINERS, 1);
  assert.equal(allowed.POST, 1);
  for (const section of [
    "EXEC",
    "IMAGES",
    "BUILD",
    "VOLUMES",
    "NETWORKS",
    "SWARM",
    "SERVICES",
    "SECRETS",
    "PLUGINS",
    "SYSTEM",
    "AUTH",
    "EVENTS",
  ])
    assert.equal(allowed[section] ?? 0, 0, `${section} stays closed`);
});

test("web and worker take launch settings from the reviewed program environment; web sends HSTS", () => {
  for (const name of ["web", "worker"]) {
    const vars = env(services[name]);
    assert.equal(vars.SOURCE_TASTER_MODE, "hosted", name);
    for (const key of [
      "LAUNCH_PROFILE",
      "DOI_PREVIEW",
      "BIBLIOGRAPHIC_PREVIEW",
    ])
      assert.equal(vars[`SOURCE_TASTER_${key}`], undefined, name);
    assert.ok(
      services[name].env_file[0].path.includes("SOURCE_TASTER_PROGRAM_ENV"),
      name,
    );
    assert.equal(vars.NODE_ENV, "production", name);
    assert.deepEqual(routesWithoutRights(enabledRoutes(vars)), [], name);
    for (const key of Object.keys(vars))
      assert.ok(
        !/^SOURCE_TASTER_(MEASURED_CONFIGURATIONS|QUALITY_EXTRACTION|GOOGLEBOOKS_ENABLED)$/.test(
          key,
        ),
        `${name} sets ${key}`,
      );
  }
  assert.equal(env(services.web).SOURCE_TASTER_HSTS, "enabled");
  assert.equal(
    env(services.web).SOURCE_TASTER_DOCUMENT_IMAGE,
    "${SOURCE_TASTER_DOCUMENT_IMAGE:?}",
  );
});

test("the proxy terminates TLS with the configured issuer and only forwards to web", () => {
  assert.match(caddyfile, /tls \{\$SOURCE_TASTER_TLS\}/);
  assert.match(
    caddyfile,
    /reverse_proxy unix\/\/run\/source-taster\/edge\/web\.sock/,
  );
  // HSTS stays with the web process (#264); the proxy sets no headers.
  assert.ok(!/Strict-Transport-Security/i.test(caddyfile));
  assert.ok(!/^\s*header\b/m.test(caddyfile));
  assert.match(caddyfile, /admin off/);
});

test("the extraction seccomp profile is a default-deny syscall allow-list that web passes to every task", async () => {
  const profile = JSON.parse(
    await readFile(join(stackDir, "extractor-seccomp.json"), "utf8"),
  );
  assert.equal(profile.defaultAction, "SCMP_ACT_ERRNO");
  assert.ok(profile.syscalls.length > 0);
  assert.ok(
    profile.syscalls.every((rule) => rule.action !== "SCMP_ACT_LOG"),
    "no audit-only escape",
  );
  const web = services.web;
  assert.ok(
    web.volumes.includes(
      "./extractor-seccomp.json:/run/source-taster/extractor-seccomp.json:ro",
    ),
  );
  assert.equal(
    env(web).SOURCE_TASTER_DOCUMENT_SECCOMP,
    "/run/source-taster/extractor-seccomp.json",
  );
});

test("application containers run read-only without capabilities", () => {
  for (const name of ["web", "worker", "backup", "migrate", "docker-api"]) {
    const service = services[name];
    assert.equal(service.read_only, true, `${name} read-only`);
    assert.deepEqual(service.cap_drop, ["ALL"], `${name} drops capabilities`);
    assert.ok(
      service.security_opt?.includes("no-new-privileges:true"),
      `${name} no-new-privileges`,
    );
  }
  for (const name of ["web", "worker", "backup"])
    assert.deepEqual(services[name].depends_on.migrate, {
      condition: "service_completed_successfully",
    });
});

test("the proxy reaches web only through the PROXY v2 socket, which no other service can open (#473)", () => {
  const socketDir = "/run/source-taster/edge";
  // Caddy writes the client address it accepted into a PROXY v2 header; it
  // trusts no forwarding header, so that address is the TCP peer it saw.
  assert.match(
    caddyfile,
    /reverse_proxy unix\/\/run\/source-taster\/edge\/web\.sock \{\s*transport http \{\s*proxy_protocol v2\s*\}\s*\}/,
  );
  assert.ok(!/trusted_proxies|client_ip_headers/.test(caddyfile));
  assert.equal(
    env(services.web).SOURCE_TASTER_PROXY_SOCKET,
    `${socketDir}/web.sock`,
  );
  const mounts = (name) =>
    (services[name].volumes ?? []).filter((v) =>
      String(v).startsWith("edge-socket:"),
    );
  assert.deepEqual(mounts("web"), [`edge-socket:${socketDir}`]);
  assert.deepEqual(mounts("proxy"), [`edge-socket:${socketDir}:ro`]);
  for (const name of Object.keys(services))
    if (!["web", "proxy"].includes(name))
      assert.deepEqual(mounts(name), [], `${name} cannot open the socket`);
  assert.deepEqual(compose.volumes["edge-socket"], {});
  // No network path from the proxy to web is left to bypass the socket.
  const proxyNetworks = networksOf(services.proxy);
  assert.deepEqual(proxyNetworks, ["public"]);
  assert.ok(!networksOf(services.web).some((n) => proxyNetworks.includes(n)));
  // The health check keeps the loopback TCP port, which needs no header.
  assert.match(
    services.web.healthcheck.test.join(" "),
    /http:\/\/127\.0\.0\.1:3100\/health\/ready/,
  );
});

test("web and worker alone can be given a qualification record, read-only, and start as a preview without one (#515)", () => {
  const mount =
    "${SOURCE_TASTER_QUALIFICATION_FILE:-/dev/null}:/run/source-taster/qualification.json:ro";
  for (const [name, service] of Object.entries(services)) {
    const reads = ["web", "worker"].includes(name);
    assert.equal((service.volumes ?? []).includes(mount), reads, name);
    // Empty without a file: the program then has no record to read.
    assert.equal(
      env(service).SOURCE_TASTER_QUALIFICATION_RECORD,
      reads
        ? "${SOURCE_TASTER_QUALIFICATION_FILE:+/run/source-taster/qualification.json}"
        : undefined,
      name,
    );
    assert.equal(
      env(service).SOURCE_TASTER_QUALIFICATION_SHA256,
      reads ? "${SOURCE_TASTER_QUALIFICATION_SHA256:-}" : undefined,
      name,
    );
  }
});
