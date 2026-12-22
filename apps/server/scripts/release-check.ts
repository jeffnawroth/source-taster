// SPDX-License-Identifier: AGPL-3.0-or-later
// Release guard (#94, ADR-0006/0025). No environment setting, synthetic test
// or receipt can promote a build: the code version and the Scoring rules
// calibration come from the code, and the Quality gate is recomputed from the
// private measurement log for exactly the code that decides Verdicts (its
// verdict digest, #514). The fifty-Check replay of the same configuration
// (#117, ADR-0007) is required on every release and is recomputed from its
// private report. Exit 78 refuses.
//
// `--profile public-preview` (#404, ADR-0030) selects the public-preview
// profile, which waives only the Measured configuration requirement. It is
// chosen by this argument alone, never by an environment setting, and its
// output names the profile. Since #480 it qualifies only a non-public
// pre-launch run; a public release needs the normal profile and a passed
// Measured configuration (#114). Both profiles refuse an enabled route
// without a rights record and Google Books while paid Plans may be active.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { scoringRulesCalibration } from "../src/checks/scoring-calibration.ts";
import { codeVersion } from "./quality/code-version.ts";
import { verdictDigest } from "../src/quality/verdict-digest.ts";
import { checkRelease } from "./quality/release.ts";
import {
  checkPreviewRelease,
  previewProfile,
  releaseProfiles,
} from "../src/quality/preview-release.ts";
import {
  loadExtraction,
  resolveConfiguration,
  readConfigurationFile,
} from "./quality/configuration.ts";

function selectedProfile(args: string[]) {
  const values: string[] = [];
  args.forEach((arg, index) => {
    if (arg === "--profile") values.push(args[index + 1] ?? "");
    else if (arg.startsWith("--profile=")) values.push(arg.slice(10));
  });
  if (values.length > 1) return { error: "--profile was given more than once" };
  const name = values[0] ?? "normal";
  if (!(releaseProfiles as readonly string[]).includes(name))
    return {
      error: `unknown release profile "${name}" (known: ${releaseProfiles.join(", ")})`,
    };
  return { name: name as (typeof releaseProfiles)[number] };
}
const profile = selectedProfile(process.argv.slice(2));
if ("error" in profile) {
  console.error(`Release refused: ${profile.error}.`);
  process.exit(78);
}

// Use the very deployment configuration bound by the deployment guard. The
// ambient SOURCE_TASTER_PAID_PLANS_ACTIVE is not an override for this evidence.
const processEnvironment = z.object({
  environment: z.record(z.string(), z.string()).optional(),
});
const reviewedDeployment = z.object({
  paidPlansActive: z.boolean().optional(),
  processes: z
    .object({
      web: processEnvironment.optional(),
      worker: processEnvironment.optional(),
    })
    .optional(),
});
let deployment: z.infer<typeof reviewedDeployment> | undefined;
try {
  if (process.env.OPS_DEPLOY_CONFIG) {
    const bytes = await readFile(process.env.OPS_DEPLOY_CONFIG);
    if (
      createHash("sha256").update(bytes).digest("hex") !==
      process.env.OPS_CONFIG_SHA256
    )
      throw new Error("deployment configuration digest");
    deployment = reviewedDeployment.parse(JSON.parse(bytes.toString("utf8")));
  }
} catch {
  console.error("Release refused: invalid reviewed deployment configuration.");
  process.exit(78);
}
const deploymentSettings = {
  paidPlansActive: deployment?.paidPlansActive,
  deploymentEnvironments: Object.values(deployment?.processes ?? {}).map(
    (entry) => entry?.environment ?? {},
  ),
};

let expected;
let configurationDigest: string | undefined;
try {
  const file = process.env.SOURCE_TASTER_QUALITY_CONFIGURATION;
  if (file) {
    configurationDigest = (await readConfigurationFile(file)).digest;
    // The preview never loads an AI adapter: it refuses when one is configured.
    const extraction =
      process.env.SOURCE_TASTER_QUALITY_EXTRACTION &&
      profile.name !== previewProfile
        ? await loadExtraction(process.env.SOURCE_TASTER_QUALITY_EXTRACTION)
        : undefined;
    expected = {
      extractionCodeDigest: extraction?.codeDigest,
      configuration: await resolveConfiguration(
        file,
        extraction?.model ?? null,
        extraction?.configuration ?? null,
      ),
      aiModel: extraction?.model ?? null,
      aiConfiguration: extraction?.configuration ?? null,
    };
  }
} catch (error) {
  console.error(
    `Release refused: invalid Measured configuration: ${(error as Error).message}`,
  );
  process.exit(78);
}

if (profile.name === previewProfile) {
  // The reviewed configuration is optional here: when given it is compared
  // with the replay exactly as in the normal profile.
  const preview = await checkPreviewRelease({
    ...deploymentSettings,
    repositoryRoot: fileURLToPath(new URL("../../../", import.meta.url)),
    loadReport: process.env.SOURCE_TASTER_LOAD_REPORT || undefined,
    code: codeVersion(),
    env: process.env,
    expected: expected && {
      configurationDigest,
      enabledSources: expected.configuration.enabledSources,
      searchSettings: expected.configuration.searchSettings ?? null,
    },
  });
  if (!preview.releasable) {
    console.error(
      [
        `Release refused (profile ${preview.profile}): the public-preview conditions of ADR-0030 do not hold (#404).`,
        ...preview.reasons.map((reason) => `- ${reason}`),
      ].join("\n"),
    );
    process.exit(78);
  }
  console.log(
    `Release check passed (profile ${preview.profile}): a non-public pre-launch run with no quality claim. No Measured configuration was required or checked, so nothing here says the product is accurate, and this build may not serve the public: a public release needs a passed Measured configuration (#114).`,
  );
  process.exit(0);
}

const result = await checkRelease({
  ...deploymentSettings,
  root: process.env.SOURCE_TASTER_QUALITY_ROOT || undefined,
  loadReport: process.env.SOURCE_TASTER_LOAD_REPORT || undefined,
  code: { ...codeVersion(), verdictDigest: verdictDigest() },
  runtimeCalibration: scoringRulesCalibration,
  env: process.env,
  expected,
  configurationDigest,
});
if (!result.releasable) {
  console.error(
    [
      "Release refused: no eligible Measured configuration (ADR-0006/0025, #94).",
      ...result.reasons.map((reason) => `- ${reason}`),
    ].join("\n"),
  );
  process.exit(78);
}
console.log(
  "Release check passed: an eligible measurement exists for the code that decides Verdicts.",
);
