// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { legalApprovalLabel } from "../src/metadata.ts";

void test("Operator approval has its own public label in both languages", () => {
  assert.equal(
    legalApprovalLabel("en", "operator-approved"),
    "Operator approval, generator cross-checked",
  );
  assert.equal(
    legalApprovalLabel("de", "operator-approved"),
    "Betreiberfreigabe, mit einem Generator abgeglichen",
  );
  assert.equal(legalApprovalLabel("en", "lawyer-reviewed"), "Lawyer reviewed");
});
