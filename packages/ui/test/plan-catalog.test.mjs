// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rolldown } from "rolldown";

// #431: a hosted client offers Plans only while the service's public commerce
// catalog lists something for sale. Anything else fails closed: no upgradeUrl.
const pack = {
  version: "1",
  quota: 100,
  validityDays: 365,
  grossCents: 990,
  currency: "EUR",
  vatBps: 1900,
};
const { validityDays: _, ...monthly } = pack;
const pro = { ...monthly, period: "month" };
const legal = { version: "1", terms: "t", consent: "c", withdrawal: "w" };
const catalog = (packs, pro = []) => ({
  data: { packs, pro, legal },
  quota: null,
});

test("Plan offers follow the public commerce catalog and fail closed", async () => {
  const ui = new URL("../", import.meta.url).pathname;
  const contract = new URL(
    "../../contract-service/src/client.ts",
    import.meta.url,
  ).pathname;
  // CI runs this suite before `pnpm build`, so contract-service has no dist:
  // bundle its source.
  const bundle = await rolldown({
    input: join(ui, "src", "plan-catalog.ts"),
    cwd: ui,
    platform: "node",
    resolve: {
      alias: { "@source-taster/contract-service/client": contract },
    },
    external: (id) => /^(react|react-dom)(\/|$)/u.test(id),
  });
  const file = join(ui, "test", `.plan-catalog-${process.pid}.mjs`);
  try {
    const { output } = await bundle.generate({ format: "esm" });
    await writeFile(file, output[0].code);
    const { planUpgradeUrl } = await import(pathToFileURL(file).href);
    const requests = [];
    const serve =
      (reply) =>
      async (url, init = {}) => {
        requests.push({ url: String(url), init });
        return reply();
      };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    const read = (reply) =>
      planUpgradeUrl("https://service.example/", { fetch: serve(reply) });

    // Something for sale: the private web Plan page.
    assert.equal(
      await read(() => json(catalog([pack]))),
      "https://service.example/plan",
    );
    assert.equal(
      await read(() => json(catalog([], [pro]))),
      "https://service.example/plan",
    );
    // The read is anonymous and goes to the plain public path.
    assert.equal(
      requests[0].url,
      "https://service.example/v1/commerce/catalog",
    );
    assert.equal(requests[0].init.credentials, "omit");
    assert.equal(requests[0].init.headers, undefined);

    // Nothing for sale.
    assert.equal(await read(() => json(catalog([], []))), undefined);
    // A failed fetch (network or CORS).
    assert.equal(
      await read(() => Promise.reject(new TypeError("Failed to fetch"))),
      undefined,
    );
    // Commerce not configured (404) or unavailable (503).
    for (const status of [404, 503])
      assert.equal(
        await read(() => json({ title: "Unavailable" }, status)),
        undefined,
        String(status),
      );
    // An invalid body.
    assert.equal(
      await read(() => json({ data: { packs: "many" }, quota: null })),
      undefined,
    );
    assert.equal(
      await read(() => new Response("<html>", { status: 200 })),
      undefined,
    );
  } finally {
    await rm(file, { force: true });
    await bundle.close();
  }
});
