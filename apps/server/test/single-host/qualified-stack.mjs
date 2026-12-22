// SPDX-License-Identifier: AGPL-3.0-or-later
// #515, #485: the same stack without the preview profile, as a public release
// runs it: web and worker start from the image with a qualification record,
// refuse new Checks until its configuration is active, and then complete one
// under that configuration's ID. The record is synthetic (no measurement
// passed) but built on the host like the deploy guard builds a real one, so a
// Node or ICU difference between host and image, which changes the rules
// version, refuses the start here. It stops at the synthetic webpage Check:
// no Data source is called, and the contacts below are sent nowhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { syntheticRecord } from "../support/image-tree.ts";
import {
  endpoint,
  guestToken,
  standInService,
  syntheticCheck,
  syntheticReference,
} from "./operational-checks.mjs";

/** The planned launch configuration (#485): sources and search settings. */
const launchConfiguration = {
  enabledSources: ["openalex", "openlibrary", "googlebooks"],
  searchSettings: {
    activeReferencesPerCheck: 3,
    workerConcurrency: 5,
    sources: {
      openalex: { intervalMs: 100, concurrency: 3 },
      crossref: { intervalMs: 125, searchIntervalMs: 400, concurrency: 3 },
    },
  },
};

/**
 * Registers the case. It restarts web and worker in another profile, so it
 * must come after every case that needs the preview.
 */
export function registerQualifiedStack({
  compose,
  must,
  buildIdentity,
  dir,
  ca,
  site,
}) {
  test(
    "with a qualification record the images refuse Checks until activation and then complete one under the Measured configuration (#515)",
    { timeout: 300000 },
    async () => {
      const { commit, verdictDigest } = buildIdentity();
      const record = syntheticRecord(launchConfiguration, {
        commit,
        verdictDigest,
      });
      const bytes = JSON.stringify(record);
      const file = join(dir(), "qualification.json");
      await writeFile(file, bytes, { mode: 0o644 });
      await writeFile(
        join(dir(), "program.env"),
        [
          "SOURCE_TASTER_PAID_PLANS_ACTIVE=false",
          "SOURCE_TASTER_OPENLIBRARY_CONTACT=operator@source-taster.test",
          "SOURCE_TASTER_USER_AGENT_CONTACT=operator@source-taster.test",
          "SOURCE_TASTER_GOOGLEBOOKS_API_KEY=synthetic-books-key",
          "",
        ].join("\n"),
      );
      const settings = join(dir(), "stack.env");
      await writeFile(
        settings,
        [
          (await readFile(settings, "utf8")).trimEnd(),
          `SOURCE_TASTER_QUALIFICATION_FILE=${file}`,
          `SOURCE_TASTER_QUALIFICATION_SHA256=${createHash("sha256").update(bytes).digest("hex")}`,
          "",
        ].join("\n"),
      );
      const up = compose([
        "up",
        "--detach",
        "--wait",
        "--wait-timeout",
        "180",
        "web",
        "worker",
      ]);
      if (up.status !== 0)
        console.error(
          compose(["logs", "--no-color", "--tail", "50", "web", "worker"])
            .stdout,
        );
      must(up, "starting web and worker with the qualification record");

      const api = endpoint({
        host: "127.0.0.1",
        port: 443,
        servername: site,
        ca: ca(),
      });
      const token = await guestToken(
        await standInService({ compose, must, dir }),
      );
      const refused = await api("POST", "/v1/checks", {
        headers: { authorization: `Bearer ${token}` },
        body: { references: [syntheticReference] },
      });
      assert.equal(refused.status, 503, refused.body);

      // The Operator's activation, as the private service then answers it.
      const active = join(dir(), "active-configuration.json");
      await writeFile(
        active,
        JSON.stringify({
          id: record.summary.id,
          evidenceDigest: record.summary.evidenceDigest,
          version: 1,
          operationId: randomUUID(),
        }),
        { mode: 0o644 },
      );
      must(
        compose([
          "cp",
          active,
          "service:/run/stand-in/active-configuration.json",
        ]),
        "activating the configuration at the stand-in",
      );
      const { check, stored } = await syntheticCheck({ api, token });
      assert.deepEqual(
        [check.state, check.endReason],
        ["ended", "completed"],
        JSON.stringify(check),
      );
      assert.equal(stored.verdict, "not-verifiable", JSON.stringify(stored));
      assert.equal(
        check.references[0].results.at(-1).measuredConfigurationId,
        record.summary.id,
      );
    },
  );
}
