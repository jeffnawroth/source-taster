// SPDX-License-Identifier: AGPL-3.0-or-later
// #488: the deployment guard resolves the Measured configuration for the
// runtime it is about to deploy. The runtime environment then comes from the
// reviewed configuration's processes, not from the guard's own environment.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { measuredConfigurations } from "../src/quality/activation.ts";

let directory: string;
let registry: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "st488-runtime-"));
  const configuration = join(directory, "configuration.json");
  await writeFile(
    configuration,
    JSON.stringify({ enabledSources: ["europepmc"] }),
  );
  registry = join(directory, "registry.json");
  await writeFile(
    registry,
    JSON.stringify([{ configuration, root: directory }]),
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

const reasons = async (
  environment: Record<string, string | undefined> | undefined,
) => {
  const [summary] = await measuredConfigurations(registry, undefined, {
    paidPlansActive: false,
    environment,
  }).list();
  return summary!.reasons;
};

it("reads the User-Agent contact from the given runtime environment, not the process", async () => {
  vi.stubEnv("SOURCE_TASTER_USER_AGENT_CONTACT", "contact@example.invalid");
  expect(
    await reasons({
      SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
    }),
  ).not.toContain("user-agent-contact-unconfirmed");

  vi.stubEnv("SOURCE_TASTER_USER_AGENT_CONTACT", "operator@source-taster.test");
  expect(
    await reasons({
      SOURCE_TASTER_USER_AGENT_CONTACT: "contact@example.invalid",
    }),
  ).toContain("user-agent-contact-unconfirmed");
});

it("keeps reading the process environment when no runtime environment is given", async () => {
  vi.stubEnv("SOURCE_TASTER_USER_AGENT_CONTACT", "contact@example.invalid");
  expect(await reasons(undefined)).toContain("user-agent-contact-unconfirmed");
  vi.stubEnv("SOURCE_TASTER_USER_AGENT_CONTACT", "operator@source-taster.test");
  expect(await reasons(undefined)).not.toContain(
    "user-agent-contact-unconfirmed",
  );
});

// #515: a deployment runs the routes and settings of its qualification record.
it("takes unset routes and settings of a deployment from the configuration", async () => {
  const deployed = await reasons({
    SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
  });
  expect(deployed).not.toContain("runtime-route-unavailable");
  expect(deployed).not.toContain("worker-settings-mismatch");
});

it.each([
  ["another route", { SOURCE_TASTER_ARXIV_ENABLED: "true" }],
  [
    "a measured route switched off",
    { SOURCE_TASTER_EUROPEPMC_ENABLED: "false" },
  ],
  ["a preview setting", { SOURCE_TASTER_DOI_PREVIEW: "uncalibrated" }],
])("refuses a deployment that states %s", async (_, environment) => {
  expect(await reasons(environment)).toContain("runtime-route-unavailable");
});

it("refuses a deployment that states other worker settings", async () => {
  expect(
    await reasons({
      SOURCE_TASTER_SEARCH_SETTINGS: JSON.stringify({ workerConcurrency: 1 }),
    }),
  ).toContain("worker-settings-mismatch");
});

it("keeps asking a program without a record for the uncalibrated preview", async () => {
  expect(await reasons(undefined)).toContain("runtime-route-unavailable");
  vi.stubEnv("SOURCE_TASTER_DOI_PREVIEW", "uncalibrated");
  vi.stubEnv("SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW", "uncalibrated");
  expect(await reasons(undefined)).not.toContain("runtime-route-unavailable");
});
