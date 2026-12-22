// SPDX-License-Identifier: AGPL-3.0-or-later
// Local preflight, no deployment side effects. CI remains the authority for builds.
import { readFile, writeFile } from "node:fs/promises";
import { createHash, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  contactRefused,
  routesWithoutRecordingPermission,
  enabledRoutes,
  contactValid,
  openLibraryUseUnconfirmed,
  paidPlansDeploymentRefused,
  routesWithoutRights,
} from "./route-rights.mjs";
// Every refusal names the first failing check (D4, spec #458). Anything else
// that throws (a missing file, bytes that are not JSON, an unusable key)
// is reported as `unreadable`.
class Refusal extends Error {}
const refuse = (reason) => {
  throw new Refusal(reason);
};
/** Runs `read`, turning any failure into the refusal `reason`. */
async function readOr(reason, read) {
  try {
    return await read();
  } catch {
    refuse(reason);
  }
}
/** The reason of the first `[reason, holds]` pair that does not hold. */
const firstFailing = (checks) => checks.find(([, holds]) => !holds())?.[0];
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
// ADR-0030 preview profile (#421): explicit `profile: "public-preview"` only.
// Since #480 it is a non-public pre-launch mode (#278's live fifty-Check run,
// the restore drill): the config must declare `audience: "non-public"`, and
// a public release needs the normal profile with a passed Measured
// configuration (#114). The literal is repeated here so this script imports
// no TypeScript on that path.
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
// Every enabled Data source or AI route needs a rights record in
// ./route-rights.mjs, the list the release check and runtime read too
// (ADR-0030 as amended by #480). Google Books and the Internet Archive need
// paid Plans to be explicitly inactive in the config and in the runtime
// environment that the host receives (#140). Applies to both profiles. A public release also needs
// the real User-Agent contact, which Crossref always receives (#299, #486).
// `sources` are the routes of the Measured configuration, which the host runs
// from the qualification record without any route setting (#515).
function checkRoutes(c, environments, publicRelease = false, sources = []) {
  for (const environment of environments) {
    const routes = [...new Set([...enabledRoutes(environment), ...sources])];
    const [paidRoute] = paidPlansDeploymentRefused(
      routes,
      c.paidPlansActive,
      environment,
    );
    if (paidRoute) refuse(`${paidRoute}-paid-plans`);
    if (routesWithoutRights(routes).length) refuse("route-without-rights");
    if (publicRelease) {
      if (
        routes.includes("openlibrary") &&
        !contactValid(environment.SOURCE_TASTER_OPENLIBRARY_CONTACT)
      )
        refuse("openlibrary-contact-unconfirmed");
      if (contactRefused(environment)) refuse("user-agent-contact-unconfirmed");
      if (routesWithoutRecordingPermission(routes).length)
        refuse("recording-permission-unconfirmed");
      if (openLibraryUseUnconfirmed(routes))
        refuse("openlibrary-use-unconfirmed");
    }
  }
}
// Hosting targets (#460, spec #458). Each target owns only the checks and
// publication fields that differ between platforms; every shared check below
// applies unchanged to all of them. An absent `hostingTarget` means Scalingo,
// so packets and configs signed before #460 keep working; any other value
// that names no entry here is refused. `refusal(c)` returns the reason of
// the first failing target check, or undefined.
const targets = {
  scalingo: {
    refusal: (c) =>
      firstFailing([
        [
          "target-configuration",
          () =>
            c.region === "osc-fr1" &&
            /^[a-f0-9-]{36}$/.test(c.appId) &&
            c.runtime === "node24-pg18",
        ],
      ]),
    publication: (c) => ({ region: c.region, appId: c.appId }),
  },
  // One EU virtual server (#461). The guard cannot reach the host: it checks
  // the pinned OpenSSH SHA256 fingerprint of the Ed25519 host key, a Hetzner
  // EU location and the stack digest (computed by #462), all bound through
  // `configSha256`. The deploy workflow enforces the key at SSH connect and
  // recomputes the stack digest on the host.
  // Scalingo fields come first, so a relabelled Scalingo configuration is
  // reported as `target-configuration`.
  "single-host": {
    refusal: (c) =>
      firstFailing([
        [
          "target-configuration",
          () =>
            ["region", "appId", "runtime"].every(
              (key) => !Object.hasOwn(c, key),
            ),
        ],
        [
          "host-key-fingerprint",
          () =>
            typeof c.sshHostKeyFingerprint === "string" &&
            /^SHA256:[A-Za-z0-9+/]{43}$/.test(c.sshHostKeyFingerprint),
        ],
        ["location", () => ["fsn1", "nbg1", "hel1"].includes(c.location)],
        [
          "stack-digest",
          () =>
            typeof c.stackDigest === "string" &&
            /^sha256:[a-f0-9]{64}$/.test(c.stackDigest),
        ],
      ]),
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
    refuse("hosting-target");
  return targets[name];
}
// Shared by every target and profile: exact commit and configuration bytes,
// program, mode, OS-enforced extraction and the provider register; then the
// target's own checks.
function checkConfiguration(c, sha, target) {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
  const reason =
    firstFailing([
      [
        "configuration",
        () =>
          head.status === 0 &&
          /^[a-f0-9]{40}$/.test(c.commit) &&
          c.commit === head.stdout.trim() &&
          c.commit === process.env.OPS_COMMIT &&
          sha === process.env.OPS_CONFIG_SHA256 &&
          c.program === "verification" &&
          c.mode === "hosted" &&
          (!Object.hasOwn(c, "paidPlansActive") ||
            typeof c.paidPlansActive === "boolean") &&
          /^[a-f0-9]{64}$/.test(c.providerRegisterSha256),
      ],
      [
        "isolation",
        () =>
          c.extraction?.enforcement === "os-enforced" &&
          /^sha256:[a-f0-9]{64}$/.test(c.extraction?.image),
      ],
    ]) ?? target.refusal(c);
  if (reason) refuse(reason);
}
// Shared by every target and profile: Ed25519 signature over the packet
// bytes, commit, configuration SHA, time window and the packet's target.
async function readSignedPacket(c, sha) {
  const packetBytes = await readFile(process.env.OPS_APPROVAL_PACKET),
    packet = JSON.parse(packetBytes);
  const signed = verify(
    null,
    packetBytes,
    await readFile(process.env.OPS_APPROVAL_PUBLIC_KEY),
    Buffer.from(
      await readFile(process.env.OPS_APPROVAL_SIGNATURE, "utf8"),
      "base64",
    ),
  );
  if (!signed) refuse("packet");
  if (targetName(packet) !== targetName(c)) refuse("hosting-target");
  if (
    packet.commit !== c.commit ||
    packet.configSha256 !== sha ||
    Date.parse(packet.expiresAt) <= Date.now() ||
    Date.parse(packet.issuedAt) > Date.now() ||
    Date.now() - Date.parse(packet.issuedAt) > 86400000 ||
    !Number.isFinite(Date.parse(packet.issuedAt)) ||
    !Number.isFinite(Date.parse(packet.expiresAt))
  )
    refuse("packet");
  return packet;
}
function checkGates(packet, names, paidPlansActive) {
  if (
    !names.every(
      (name) =>
        packet.gates?.[name]?.status === "passed" &&
        /^[a-f0-9]{64}$/.test(packet.gates[name].evidenceSha256),
    )
  )
    refuse("gates");
  const approvalKind = packet.gates["legal-tax"].approvalKind;
  if (
    approvalKind !== "lawyer-reviewed" &&
    (paidPlansActive === true || approvalKind !== "operator-approved")
  )
    refuse("legal-approval");
}
// Never resolves, creates or activates a Measured configuration.
async function publishPreview(c, sha, target) {
  checkConfiguration(c, sha, target);
  const environments = ["web", "worker"].map(
    (name) => c.processes?.[name]?.environment,
  );
  if (
    c.audience !== "non-public" ||
    measuredFields.some((field) => c[field] !== undefined) ||
    !environments.every(
      (environment) =>
        environment?.SOURCE_TASTER_LAUNCH_PROFILE === previewProfile &&
        measuredEnvironment.every((key) => environment[key] === undefined),
    )
  )
    refuse("launch-profile");
  checkRoutes(c, environments);
  const packet = await readSignedPacket(c, sha);
  // A packet with Measured evidence was signed for the wrong profile.
  if (waivedForPreview.some((name) => packet.gates?.[name] !== undefined))
    refuse("gates");
  checkGates(packet, previewRequired, c.paidPlansActive);
  if (
    !process.env.SOURCE_TASTER_LOAD_REPORT ||
    measuredEnvironment.some((key) => process.env[key] !== undefined)
  )
    refuse("preview-environment");
  const release = spawnSync(
    process.execPath,
    ["apps/server/scripts/release-check.ts", "--profile", previewProfile],
    { stdio: "ignore", env: process.env },
  );
  if (release.status !== 0) refuse("release-not-qualified");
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
      audience: "non-public",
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
    checkConfiguration(c, sha, target);
    if (
      !/^sha256:[a-f0-9]{64}$/.test(c.measuredConfiguration) ||
      !/^sha256:[a-f0-9]{64}$/.test(c.configurationDigest) ||
      !/^sha256:[a-f0-9]{64}$/.test(c.measuredConfigurationEvidence) ||
      !/^[a-f0-9]{64}$/.test(c.registrySha256) ||
      (Object.hasOwn(c, "audience") && c.audience !== "public")
    )
      refuse("configuration");
    const environments = ["web", "worker"].map(
      (name) => c.processes?.[name]?.environment ?? {},
    );
    if (
      environments.some((env) => env.SOURCE_TASTER_LAUNCH_PROFILE !== undefined)
    )
      refuse("launch-profile");
    checkRoutes(c, environments, true);
    // Approval packet is signed outside the repository by the Operator/deputy.
    // It does not replace recomputation of release/quality/load/CI checks.
    const packet = await readSignedPacket(c, sha);
    checkGates(packet, required, c.paidPlansActive);
    if (
      !process.env.SOURCE_TASTER_MEASURED_CONFIGURATIONS ||
      !process.env.SOURCE_TASTER_QUALITY_CONFIGURATION ||
      !process.env.SOURCE_TASTER_QUALITY_ROOT ||
      !process.env.SOURCE_TASTER_LOAD_REPORT ||
      !process.env.OPS_QUALIFICATION_RECORD
    )
      refuse("measured-configuration");
    // The release guard recomputes Quality gate and load evidence, including
    // receipt bindings to the exact measurement log for live-only Data sources.
    const release = spawnSync(
      process.execPath,
      ["apps/server/scripts/release-check.ts"],
      { stdio: "ignore", env: process.env },
    );
    if (release.status !== 0) refuse("release-not-qualified");
    const registryBytes = await readOr("registry-binding", () =>
      readFile(process.env.SOURCE_TASTER_MEASURED_CONFIGURATIONS),
    );
    if (
      createHash("sha256").update(registryBytes).digest("hex") !==
      c.registrySha256
    )
      refuse("registry-binding");
    const configuration = await readOr("configuration-binding", async () => {
      const { readConfigurationFile } =
        await import("../src/quality/configuration.ts");
      return readConfigurationFile(
        process.env.SOURCE_TASTER_QUALITY_CONFIGURATION,
      );
    });
    if (configuration.digest !== c.configurationDigest)
      refuse("configuration-binding");
    const selected = await readOr(
      "selected-configuration-not-qualified",
      async () => {
        const { measuredConfigurations } =
          await import("../src/quality/activation.ts");
        // Judge the runtime this configuration deploys, not this runner (#488).
        return measuredConfigurations(
          process.env.SOURCE_TASTER_MEASURED_CONFIGURATIONS,
          undefined,
          {
            paidPlansActive: c.paidPlansActive,
            environment: environments[0],
            deploymentEnvironments: environments,
          },
        ).resolve(c.measuredConfiguration, c.measuredConfigurationEvidence);
      },
    );
    checkRoutes(c, environments, true, selected.configuration.enabledSources);
    const { conflictingSettings, qualificationRecord } = await readOr(
      "qualification-record",
      () => import("../src/quality/qualification-record.ts"),
    );
    // The hosted program refuses to start next to such a setting.
    if (
      environments.some(
        (environment) =>
          conflictingSettings(selected.configuration, environment).length > 0,
      )
    )
      refuse("runtime-settings");
    if (
      !selected.summary.eligible ||
      selected.summary.codeVersion !== c.commit ||
      selected.summary.configurationDigest !== c.configurationDigest
    )
      refuse("selected-configuration-not-qualified");
    // What the host needs of this result (#515), and the digest that pins it.
    // `wx`: a record left by an earlier run is never replaced or passed on.
    const qualificationSha256 = await readOr(
      "qualification-record",
      async () => {
        const record = JSON.stringify(qualificationRecord(selected));
        const digest = createHash("sha256").update(record).digest("hex");
        const file = process.env.OPS_QUALIFICATION_RECORD;
        await writeFile(file, record, { flag: "wx" });
        await writeFile(`${file}.sha256`, `${digest}\n`, { flag: "wx" });
        return digest;
      },
    );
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
        qualificationSha256,
        audience: "public",
        complete: true,
      }),
    );
  }
} catch (error) {
  const reason = error instanceof Refusal ? error.message : "unreadable";
  console.error(JSON.stringify({ code: "deployment-refused", reason }));
  process.exitCode = 78;
}
