// SPDX-License-Identifier: AGPL-3.0-or-later
// #515: the deployable hosted web and worker processes run a Measured
// configuration from its qualification record: from a tree without `.git`,
// with no git reachable and no Reference test set, log or load report.
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ConfigurationInspectionResponse } from "@source-taster/contract-internal";
import { CheckResponse } from "@source-taster/contract-verification";
import { setupDatabase } from "../scripts/db-setup.ts";
import { newAccount, startAccountApi } from "./support/account-api.ts";
import { physicsReference } from "./support/doi-fixtures.ts";
import { imageTree, syntheticRecord } from "./support/image-tree.ts";
import { testDatabase } from "./support/processes.ts";

const image = imageTree();
const record = syntheticRecord({
  enabledSources: ["openalex", "openlibrary", "googlebooks"],
});
const qualified = {
  id: record.summary.id,
  evidenceDigest: record.summary.evidenceDigest,
};
/** The Operator's activation, as the private service answers it. */
let active:
  (typeof qualified & { version: number; operationId: string }) | null = null;
let version = 0;
let activeCalls = 0;
const activate = (change: Partial<typeof qualified> = {}) => {
  active = {
    ...qualified,
    ...change,
    version: ++version,
    operationId: randomUUID(),
  };
};
let api: Awaited<ReturnType<typeof startAccountApi>>;
beforeAll(async () => {
  const database = testDatabase();
  await setupDatabase(database.adminUrl, database.appUrl);
  api = await startAccountApi({
    database,
    measured: {
      directory: image.directory,
      env: {
        ...image.record(record),
        SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
        SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@source-taster.test",
        SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
        SOURCE_TASTER_GOOGLEBOOKS_API_KEY: "synthetic-books-key",
      },
    },
    worker: true,
    // Below 32768, where Linux starts to hand out ports to outgoing connections.
    apiPort: 28114,
    servicePort: 28115,
    service: (request) => {
      if (request.url !== "/internal/configuration/active") return undefined;
      activeCalls++;
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { active },
      };
    },
  });
});
afterAll(async () => {
  await api?.stop();
  image.remove();
});

function submit() {
  const headers = {
    authorization: `Bearer ${api.token(newAccount())}`,
    "content-type": "application/json",
  };
  return {
    created: fetch(`${api.apiUrl}/v1/checks`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: physicsReference }),
    }),
    read: async (id: string) =>
      CheckResponse.parse(
        await (
          await fetch(`${api.apiUrl}/v1/checks/${id}`, { headers })
        ).json(),
      ).data,
  };
}

it("offers its configuration for activation and refuses work until one is active", async () => {
  const inspection = await api.inspectConfigurations();
  expect(inspection.status).toBe(200);
  const { configurations } = ConfigurationInspectionResponse.parse(
    await inspection.json(),
  );
  expect(configurations).toHaveLength(1);
  expect(configurations[0]).toMatchObject({ ...qualified, eligible: true });
  // The private service refuses an inspection older than 30 seconds.
  expect(
    Math.abs(Date.now() - Date.parse(configurations[0]!.checkedAt)),
  ).toBeLessThan(30_000);
  expect((await submit().created).status).toBe(503);
});

it("completes a Check under the recorded configuration, reachable from the edge with HSTS", async () => {
  activate();
  const external = Object.values(networkInterfaces())
    .flat()
    .find((address) => address?.family === "IPv4" && !address.internal);
  if (external) {
    const edge = new URL(api.apiUrl);
    edge.hostname = external.address;
    expect((await fetch(`${edge.origin}/health`)).status).toBe(200);
  }
  const { created, read } = submit();
  const response = await created;
  expect(response.status).toBe(201);
  expect(response.headers.get("strict-transport-security")).toBe(
    "max-age=31536000",
  );
  const { id } = CheckResponse.parse(await response.json()).data;
  await expect.poll(async () => (await read(id)).state).toBe("ended");
  expect((await read(id)).references[0]!.results.at(-1)).toMatchObject({
    measuredConfigurationId: qualified.id,
    outcome: { kind: "verdict", verdict: "correct" },
  });
});

it.each([
  ["another configuration", { id: `sha256:${"1".repeat(64)}` }],
  ["other evidence", { evidenceDigest: `sha256:${"1".repeat(64)}` }],
])("refuses work while %s is active", async (_, change) => {
  activate(change);
  expect((await submit().created).status).toBe(503);
});

it("commits no Verdict once the configuration is revoked during a Check", async () => {
  activate();
  const held = api.fixtures.hold("/works/10.1038/nphys1170");
  const { created, read } = submit();
  const { id } = CheckResponse.parse(await (await created).json()).data;
  await held.arrived;
  active = null;
  const before = activeCalls;
  held.release();
  // The worker asks the authority again before it goes on, and is refused.
  await expect.poll(() => activeCalls).toBeGreaterThan(before);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const check = await read(id);
  expect(check.state).not.toBe("ended");
  expect(
    check.references[0]!.results.some(
      ({ outcome }) => outcome.kind === "verdict",
    ),
  ).toBe(false);
});

it("starts neither process once the record's bytes change", async () => {
  appendFileSync(image.recordPath, "\n");
  const refusal =
    "Configuration error: The qualification record cannot be used: its bytes differ from the pinned digest (#515).";
  await expect(api.restartWeb()).rejects.toThrow(refusal);
  await expect(api.restartWorker()).rejects.toThrow(refusal);
});
