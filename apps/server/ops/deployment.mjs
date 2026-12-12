// SPDX-License-Identifier: AGPL-3.0-or-later
// Local preflight, no deployment side effects. CI remains the authority for builds.
import { readFile } from "node:fs/promises";
import { createHash, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
const required = [
  "ci",
  "security",
  "licenses",
  "source-publication",
  "quality",
  "calibration",
  "load-replay",
  "live-load",
  "sources",
  "providers",
  "isolation",
  "browser",
  "legal-tax",
  "selected-dependencies",
  "hosting",
  "recovery",
  "active-configuration",
];
// ADR-0030 public preview (#421): explicit `profile: "public-preview"` only.
// The literal is repeated here so this script imports nothing on that path.
const previewProfile = "public-preview";
const waivedForPreview = ["quality", "calibration", "active-configuration"];
const previewRequired = required.filter(
  (name) => !waivedForPreview.includes(name),
);
// A preview configuration names no Measured configuration at all.
const measuredFields = [
  "measuredConfiguration",
  "configurationDigest",
  "measuredConfigurationEvidence",
  "registrySha256",
];
// Mirrors the runtime refusals of the preview launch profile (#409).
const measuredEnvironment = [
  "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
  "SOURCE_TASTER_QUALITY_EXTRACTION",
];
// Mirrors `deferredRoutes` in apps/server/src/quality/public-preview.ts
// (ADR-0030): the reviewed runtime environment enables none of them.
const deferredSourceRoutes = [
  "semanticscholar",
  "openlibrary",
  "googlebooks",
  "url",
  "internetarchive",
  "openalex",
];
const enablesDeferredRoute = (environment) =>
  environment.SOURCE_TASTER_AI_EXTRACTION !== undefined ||
  deferredSourceRoutes.some(
    (route) =>
      environment[`SOURCE_TASTER_${route.toUpperCase()}_ENABLED`] === "true",
  );
// Hosting targets (#460, spec #458). Each target owns only the checks and
// publication fields that differ between platforms; every shared check below
// applies unchanged to all of them. An absent `hostingTarget` means Scalingo,
// so packets and configs signed before #460 keep working; any other value
// that names no entry here is refused.
const targets = {
  scalingo: {
    accepts: (c) =>
      c.region === "osc-fr1" &&
      /^[a-f0-9-]{36}$/.test(c.appId) &&
      c.runtime === "node24-pg18",
    publication: (c) => ({ region: c.region, appId: c.appId }),
  },
  // One EU virtual server (#461). The guard cannot reach the host: it checks
  // the pinned OpenSSH SHA256 fingerprint of the Ed25519 host key, a Hetzner
  // EU location and the stack digest (computed by #462), all bound through
  // `configSha256`. The deploy workflow enforces the key at SSH connect and
  // recomputes the stack digest on the host.
  "single-host": {
    accepts: (c) =>
      typeof c.sshHostKeyFingerprint === "string" &&
      /^SHA256:[A-Za-z0-9+/]{43}$/.test(c.sshHostKeyFingerprint) &&
      ["fsn1", "nbg1", "hel1"].includes(c.location) &&
      typeof c.stackDigest === "string" &&
      /^sha256:[a-f0-9]{64}$/.test(c.stackDigest) &&
      ["region", "appId", "runtime"].every((key) => !Object.hasOwn(c, key)),
    publication: (c) => ({
      hostingTarget: "single-host",
      location: c.location,
      sshHostKeyFingerprint: c.sshHostKeyFingerprint,
      stackDigest: c.stackDigest,
    }),
  },
};
const targetName = (record) =>
  Object.hasOwn(record, "hostingTarget") ? record.hostingTarget : "scalingo";
function hostingTarget(c) {
  const name = targetName(c);
  if (typeof name !== "string" || !Object.hasOwn(targets, name))
    throw Error("deployment-configuration");
  return targets[name];
}
// Shared by every target and profile: exact commit and configuration bytes,
// program, mode, OS-enforced extraction and the provider register.
function sharedConfigurationHolds(c, sha) {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
  return (
    head.status === 0 &&
    /^[a-f0-9]{40}$/.test(c.commit) &&
    c.commit === head.stdout.trim() &&
    c.commit === process.env.OPS_COMMIT &&
    sha === process.env.OPS_CONFIG_SHA256 &&
    c.program === "verification" &&
    c.mode === "hosted" &&
    (!Object.hasOwn(c, "paidPlansActive") ||
      typeof c.paidPlansActive === "boolean") &&
    c.extraction?.enforcement === "os-enforced" &&
    /^sha256:[a-f0-9]{64}$/.test(c.extraction?.image) &&
    /^[a-f0-9]{64}$/.test(c.providerRegisterSha256)
  );
}
// Shared by every target and profile: Ed25519 signature over the packet
// bytes, commit, configuration SHA, time window and the packet's target.
async function readSignedPacket(c, sha) {
  const packetBytes = await readFile(process.env.OPS_APPROVAL_PACKET),
    packet = JSON.parse(packetBytes);
  if (
    !verify(
      null,
      packetBytes,
      await readFile(process.env.OPS_APPROVAL_PUBLIC_KEY),
      Buffer.from(
        await readFile(process.env.OPS_APPROVAL_SIGNATURE, "utf8"),
        "base64",
      ),
    ) ||
    packet.commit !== c.commit ||
    packet.configSha256 !== sha ||
    targetName(packet) !== targetName(c) ||
    Date.parse(packet.expiresAt) <= Date.now() ||
    Date.parse(packet.issuedAt) > Date.now() ||
    Date.now() - Date.parse(packet.issuedAt) > 86400000 ||
    !Number.isFinite(Date.parse(packet.issuedAt)) ||
    !Number.isFinite(Date.parse(packet.expiresAt))
  )
    throw Error("deployment-evidence");
  return packet;
}
function gatesPassed(packet, names, paidPlansActive) {
  const approvalKind = packet.gates?.["legal-tax"]?.approvalKind;
  return (
    (approvalKind === "lawyer-reviewed" ||
      (paidPlansActive !== true && approvalKind === "operator-approved")) &&
    names.every(
      (name) =>
        packet.gates?.[name]?.status === "passed" &&
        /^[a-f0-9]{64}$/.test(packet.gates[name].evidenceSha256),
    )
  );
}
// Never resolves, creates or activates a Measured configuration.
async function publishPreview(c, sha, target) {
  if (
    !sharedConfigurationHolds(c, sha) ||
    !target.accepts(c) ||
    measuredFields.some((field) => c[field] !== undefined) ||
    !["web", "worker"].every((name) => {
      const environment = c.processes?.[name]?.environment;
      return (
        environment?.SOURCE_TASTER_LAUNCH_PROFILE === previewProfile &&
        measuredEnvironment.every((key) => environment[key] === undefined) &&
        !enablesDeferredRoute(environment)
      );
    })
  )
    throw Error("deployment-configuration");
  const packet = await readSignedPacket(c, sha);
  if (
    // A packet with Measured evidence was signed for the wrong profile.
    waivedForPreview.some((name) => packet.gates?.[name] !== undefined) ||
    !gatesPassed(packet, previewRequired, c.paidPlansActive)
  )
    throw Error("deployment-evidence");
  if (
    !process.env.SOURCE_TASTER_LOAD_REPORT ||
    measuredEnvironment.some((key) => process.env[key] !== undefined)
  )
    throw Error("preview-environment");
  const release = spawnSync(
    process.execPath,
    ["apps/server/scripts/release-check.ts", "--profile", previewProfile],
    { stdio: "ignore", env: process.env },
  );
  if (release.status !== 0) throw Error("release-not-qualified");
  console.log(
    JSON.stringify({
      version: 1,
      program: "verification",
      profile: previewProfile,
      commit: c.commit,
      configSha256: sha,
      ...target.publication(c),
      configuration: null,
      measuredConfiguration: null,
      registrySha256: null,
      releaseCheckExitCode: release.status,
      issuedAt: packet.issuedAt,
      expiresAt: packet.expiresAt,
      gates: Object.fromEntries(
        previewRequired.map((name) => [name, packet.gates[name]]),
      ),
      activationEvidenceSha256: null,
      configurationDigest: null,
      evidenceDigest: null,
      complete: true,
    }),
  );
}
try {
  const bytes = await readFile(process.env.OPS_DEPLOY_CONFIG),
    c = JSON.parse(bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const target = hostingTarget(c);
  if (c.profile === previewProfile) await publishPreview(c, sha, target);
  else {
    if (
      !sharedConfigurationHolds(c, sha) ||
      !target.accepts(c) ||
      !/^sha256:[a-f0-9]{64}$/.test(c.measuredConfiguration) ||
      !/^sha256:[a-f0-9]{64}$/.test(c.configurationDigest) ||
      !/^sha256:[a-f0-9]{64}$/.test(c.measuredConfigurationEvidence) ||
      !/^[a-f0-9]{64}$/.test(c.registrySha256)
    )
      throw Error("deployment-configuration");
    // Approval packet is signed outside the repository by the Operator/deputy.
    // It does not replace recomputation of release/quality/load/CI checks.
    const packet = await readSignedPacket(c, sha);
    if (!gatesPassed(packet, required, c.paidPlansActive))
      throw Error("deployment-evidence");
    if (
      !process.env.SOURCE_TASTER_MEASURED_CONFIGURATIONS ||
      !process.env.SOURCE_TASTER_QUALITY_CONFIGURATION ||
      !process.env.SOURCE_TASTER_QUALITY_ROOT ||
      !process.env.SOURCE_TASTER_LOAD_REPORT
    )
      throw Error("measured-configuration");
    // Existing release guard recomputes the frozen quality/calibration/load report.
    const release = spawnSync(
      process.execPath,
      ["apps/server/scripts/release-check.ts"],
      { stdio: "ignore", env: process.env },
    );
    if (release.status !== 0) throw Error("release-not-qualified");
    const registryBytes = await readFile(
      process.env.SOURCE_TASTER_MEASURED_CONFIGURATIONS,
    );
    if (
      createHash("sha256").update(registryBytes).digest("hex") !==
      c.registrySha256
    )
      throw Error("registry-binding");
    const { readConfigurationFile } =
      await import("../src/quality/configuration.ts");
    if (
      (
        await readConfigurationFile(
          process.env.SOURCE_TASTER_QUALITY_CONFIGURATION,
        )
      ).digest !== c.configurationDigest
    )
      throw Error("configuration-binding");
    const { measuredConfigurations } =
      await import("../src/quality/activation.ts");
    const selected = await measuredConfigurations().resolve(
      c.measuredConfiguration,
      c.measuredConfigurationEvidence,
    );
    if (
      !selected.summary.eligible ||
      selected.summary.codeVersion !== c.commit ||
      selected.summary.configurationDigest !== c.configurationDigest
    )
      throw Error("selected-configuration-not-qualified");
    console.log(
      JSON.stringify({
        version: 1,
        program: "verification",
        profile: "normal",
        commit: c.commit,
        configSha256: sha,
        ...target.publication(c),
        configuration: c.measuredConfiguration,
        measuredConfiguration: c.measuredConfiguration,
        registrySha256: c.registrySha256,
        releaseCheckExitCode: release.status,
        issuedAt: packet.issuedAt,
        expiresAt: packet.expiresAt,
        gates: packet.gates,
        activationEvidenceSha256:
          packet.gates["active-configuration"].evidenceSha256,
        configurationDigest: c.configurationDigest,
        evidenceDigest: c.measuredConfigurationEvidence,
        complete: true,
      }),
    );
  }
} catch {
  console.error(JSON.stringify({ code: "deployment-refused" }));
  process.exitCode = 78;
}
