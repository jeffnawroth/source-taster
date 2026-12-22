// SPDX-License-Identifier: AGPL-3.0-or-later
// #515: a hosted release takes its Data sources from the qualification
// record, so a deployment that leaves every route unset is judged by the
// sources of the reviewed configuration.
import assert from "node:assert/strict";
import { test } from "node:test";
import { routeRightsReasons } from "../src/quality/route-rights.ts";

const configured = ["openalex", "openlibrary", "googlebooks"];
const deployment = {
  SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
  SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@source-taster.test",
  SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
};
const release = (deployed: Record<string, string>) =>
  routeRightsReasons({
    env: {},
    paidPlansActive: false,
    publicRelease: true,
    configured,
    deploymentEnvironments: [deployment, deployed],
  });

test("accepts a deployment that leaves the measured routes unset", () => {
  assert.deepEqual(release(deployment), []);
});

test("refuses it without the real contact or a stated free launch", () => {
  assert.deepEqual(
    release({ ...deployment, SOURCE_TASTER_OPENLIBRARY_CONTACT: "" }),
    ["openlibrary-contact-unconfirmed"],
  );
  assert.deepEqual(
    release({ ...deployment, SOURCE_TASTER_USER_AGENT_CONTACT: "" }),
    ["user-agent-contact-unconfirmed"],
  );
  assert.deepEqual(
    release({ ...deployment, SOURCE_TASTER_PAID_PLANS_ACTIVE: "true" }),
    ["googlebooks-with-paid-plans"],
  );
});
