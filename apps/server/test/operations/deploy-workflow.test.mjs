// SPDX-License-Identifier: AGPL-3.0-or-later
// #422: the manual deploy workflow loads its protected inputs per profile.
// This runs the workflow's own input step with bash against throwaway files;
// none of it is deployment evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const workflow = parse(
  await readFile(
    join(root, ".github", "workflows", "deploy-scalingo.yml"),
    "utf8",
  ),
);
const step = workflow.jobs.deploy.steps.find(
  (s) => s.name === "Load protected, signed exact-configuration evidence",
);

assert.ok(step, "input step renamed or removed");

async function load(config, inputs = {}, sha) {
  const work = await mkdtemp(join(tmpdir(), "st-deploy-inputs-"));
  try {
    await mkdir(join(work, ".qualification", "root"), { recursive: true });
    await writeFile(join(work, ".qualification", "load.json"), "{}");
    await writeFile(join(work, ".qualification", "config.json"), "{}");
    await writeFile(join(work, ".qualification", "extraction.mjs"), "");
    const runnerTemp = join(work, "runner");
    await mkdir(runnerTemp);
    const githubEnv = join(work, "github-env");
    await writeFile(githubEnv, "");
    const bytes = JSON.stringify(config);
    // Every `${{ … }}` input of the step exists; unset ones are empty.
    const env = Object.fromEntries(Object.keys(step.env).map((k) => [k, ""]));
    const run = spawnSync("bash", ["-c", step.run], {
      cwd: work,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        ...env,
        CONFIG: bytes,
        APPROVAL: "{}",
        APPROVAL_SIGNATURE: "c2ln",
        APPROVAL_KEY: "key",
        LOAD_REPORT: ".qualification/load.json",
        ...inputs,
        OPS_CONFIG_SHA256:
          sha ?? createHash("sha256").update(bytes).digest("hex"),
        RUNNER_TEMP: runnerTemp,
        GITHUB_ENV: githubEnv,
      },
    });
    const exported = Object.fromEntries(
      (await readFile(githubEnv, "utf8"))
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf("=")), line]),
    );
    return {
      status: run.status,
      exported: Object.keys(exported).sort(),
      registryWritten: existsSync(join(runnerTemp, "registry.json")),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const approvals = [
  "OPS_APPROVAL_PACKET",
  "OPS_APPROVAL_PUBLIC_KEY",
  "OPS_APPROVAL_SIGNATURE",
  "OPS_DEPLOY_CONFIG",
];
const normalInputs = {
  MEASURED_REGISTRY: '{"configurations":[]}',
  QUALITY_EXTRACTION: ".qualification/extraction.mjs",
  QUALITY_CONFIGURATION_FILE: ".qualification/config.json",
  QUALITY_ROOT: ".qualification/root",
};
const preview = { profile: "public-preview", appId: "app" };

test("the public preview loads no Measured registry and no AI extraction", async () => {
  assert.deepEqual(await load(preview), {
    status: 0,
    exported: [...approvals, "SOURCE_TASTER_LOAD_REPORT"].sort(),
    registryWritten: false,
  });
  // Inputs left on the protected environment are ignored, not exported.
  assert.deepEqual(await load(preview, normalInputs), {
    status: 0,
    exported: [
      ...approvals,
      "SOURCE_TASTER_LOAD_REPORT",
      "SOURCE_TASTER_QUALITY_CONFIGURATION",
    ].sort(),
    registryWritten: false,
  });
});

test("the public preview still requires the load report and keeps the configuration file inside the qualification checkout", async () => {
  assert.notEqual(
    (await load(preview, { LOAD_REPORT: ".qualification/missing.json" }))
      .status,
    0,
  );
  assert.notEqual(
    (await load(preview, { QUALITY_CONFIGURATION_FILE: "config.json" })).status,
    0,
  );
});

test("any other profile loads exactly the normal inputs", async () => {
  const normal = [
    ...approvals,
    "SOURCE_TASTER_LOAD_REPORT",
    "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
    "SOURCE_TASTER_QUALITY_CONFIGURATION",
    "SOURCE_TASTER_QUALITY_EXTRACTION",
    "SOURCE_TASTER_QUALITY_ROOT",
  ].sort();
  for (const profile of [undefined, "normal", "Public-Preview", "preview"]) {
    assert.deepEqual(await load({ profile, appId: "app" }, normalInputs), {
      status: 0,
      exported: normal,
      registryWritten: true,
    });
    for (const missing of Object.keys(normalInputs))
      assert.notEqual(
        (
          await load(
            { profile, appId: "app" },
            {
              ...normalInputs,
              [missing]: "",
            },
          )
        ).status,
        0,
        `${profile} without ${missing}`,
      );
  }
});

test("every protected approval input is required", async () => {
  for (const missing of [
    "CONFIG",
    "APPROVAL",
    "APPROVAL_SIGNATURE",
    "APPROVAL_KEY",
  ])
    assert.notEqual(
      (await load(preview, { [missing]: "" })).status,
      0,
      missing,
    );
});

test("the profile is read only from the configuration bytes the input SHA binds", async () => {
  const run = await load(preview, {}, "0".repeat(64));
  assert.notEqual(run.status, 0);
  assert.deepEqual(run.exported, []);
  assert.ok(
    !JSON.stringify(workflow.on.workflow_dispatch.inputs).includes("profile"),
  );
});

test("the Scalingo workflow loads only a Scalingo configuration", async () => {
  for (const config of [preview, { profile: "normal", appId: "app" }]) {
    for (const hostingTarget of [undefined, "scalingo"])
      assert.equal(
        (await load({ ...config, hostingTarget }, normalInputs)).status,
        0,
        `${hostingTarget}`,
      );
    for (const hostingTarget of ["single-host", "Scalingo", "", null]) {
      const run = await load({ ...config, hostingTarget }, normalInputs);
      assert.notEqual(run.status, 0, `${hostingTarget}`);
      assert.deepEqual(run.exported, []);
    }
  }
});
