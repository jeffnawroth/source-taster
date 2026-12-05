// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional diagnostic qualification. Private inputs and full results stay outside
// this checkout; stdout contains counts only. This is not the AI release gate.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { startReplay } from "../../server/scripts/quality/replay.ts";
import { FixtureEntry } from "../../server/scripts/quality/dataset.ts";
import { startTestService } from "../../server/test/support/service.ts";
import { buildExtension } from "../e2e/support/build.ts";
import { launchFirefox } from "../e2e/support/firefox.ts";
import { until } from "../e2e/support/chromium.ts";
import {
  qualificationApiPort,
  qualificationWebPort,
} from "../e2e/support/qualification-ports.ts";
import type { Check } from "@source-taster/contract-verification/v2";

const privateRoot = process.env.SOURCE_TASTER_QUALIFICATION_ROOT;
if (!privateRoot)
  throw new Error(
    "Set SOURCE_TASTER_QUALIFICATION_ROOT to the private qualification checkout",
  );
const root = resolve(privateRoot);
const checkout = resolve(import.meta.dirname, "../../..");
const fromCheckout = relative(checkout, root);
// Inside the checkout (or the checkout itself) unless the relative path leaves it.
const insideCheckout =
  fromCheckout === "" ||
  !(
    fromCheckout === ".." ||
    fromCheckout.startsWith(`..${sep}`) ||
    isAbsolute(fromCheckout)
  );
if (insideCheckout)
  throw new Error("Qualification data must remain outside the public checkout");
const directory = join(
  root,
  "browser-parity",
  new Date().toISOString().replaceAll(":", "-"),
);
await mkdir(directory, { recursive: true });
const records = JSON.parse(
  await readFile(join(root, "parity-set/records.json"), "utf8"),
) as { input: string }[];
if (records.length !== 50) throw new Error("Expected 50 frozen parity records");
const fixtures = JSON.parse(
  await readFile(join(root, "reference-test-set/fixtures.json"), "utf8"),
) as { entries: unknown[] };
const configuration = JSON.parse(
  await readFile(join(root, "build/config-diagnostic.json"), "utf8"),
) as { enabledSources: string[]; searchSettings: object };
const replay = await startReplay(
  fixtures.entries.map((entry) => FixtureEntry.parse(entry)),
);
const service = await startTestService(qualificationApiPort, 0, {
  ...replay.env,
  SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
  SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
  SOURCE_TASTER_ARXIV_ENABLED: String(
    configuration.enabledSources.includes("arxiv"),
  ),
  SOURCE_TASTER_SEARCH_SETTINGS: JSON.stringify(configuration.searchSettings),
});
const webPort = String(qualificationWebPort);
// Detached: the pnpm wrapper and Vite share one process group that is
// terminated as a whole, so a failed run cannot orphan the dev server.
const vite = spawn(
  "pnpm",
  ["--filter", "@source-taster/web", "dev", "--port", webPort, "--strictPort"],
  {
    cwd: checkout,
    env: { ...process.env, SOURCE_TASTER_API_URL: service.apiUrl },
    stdio: "ignore",
    detached: true,
  },
);
const signalViteGroup = (signal: NodeJS.Signals) => {
  if (vite.pid === undefined) return;
  try {
    process.kill(-vite.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
};
const viteGroupAlive = () => {
  if (vite.pid === undefined) return false;
  try {
    process.kill(-vite.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
};
let build: Awaited<ReturnType<typeof buildExtension>> | undefined;
let browser: Awaited<ReturnType<typeof launchFirefox>> | undefined;
try {
  const webUrl = `http://127.0.0.1:${webPort}`;
  await until(
    async () => (await fetch(webUrl)).ok,
    "Qualification web server did not start",
    60_000,
  );
  build = await buildExtension("firefox", {
    SOURCE_TASTER_EXTENSION_API_URL: service.apiUrl,
    SOURCE_TASTER_EXTENSION_WEBSITE_URL: webUrl,
  });
  browser = await launchFirefox(build.outDir);
  await browser.clickToolbarButton();
  const extensionUrl = await until(
    async () => (await browser!.sidebar()).url,
    "Sidebar did not open",
  );
  await browser.clickToolbarButton();
  const results: Check[] = [];
  for (const [client, url] of [
    ["web", webUrl],
    ["extension-tab", extensionUrl],
  ] as const) {
    await browser.navigate(url!);
    await until(
      () => browser!.content<boolean>('!!document.querySelector("textarea")'),
      "Intake did not render",
    );
    await browser.content(`(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (String(args[0]).endsWith("/v2/checks") && args[1]?.method === "POST") {
          window.__qualificationCheck = (await response.clone().json()).data;
        }
        return response;
      };
      return true;
    })()`);
    await browser.fill("textarea", records.map((r) => r.input).join("\n\n"));
    // Validate the exact input fixture before submitting it through the UI.
    const exact = await browser.content<boolean>(
      `document.querySelector("textarea").value === ${JSON.stringify(records.map((r) => r.input).join("\n\n"))}`,
    );
    if (!exact) throw new Error("Parity input differs from frozen input");
    await browser.press('.intake-submit button[type="submit"]');
    const created = await until(
      () =>
        browser!.content<Check | false>("window.__qualificationCheck || false"),
      "No Check was submitted by the client",
      60_000,
    );
    const check = await until(
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const response = await fetch(
          `${service.apiUrl}/v2/checks/${created.id}`,
        );
        const data = ((await response.json()) as { data: Check }).data;
        return data?.state === "ended" && data;
      },
      "Parity Check did not end",
      600_000,
    );
    results.push(check);
    await writeFile(
      join(directory, `${client}.json`),
      JSON.stringify({ browser: browser.version, check }, null, 2),
    );
    console.log(
      JSON.stringify({
        client,
        references: check.references.length,
        ended: true,
      }),
    );
  }
  const summarize = (check: Check) =>
    check.references.map((slot) => ({
      originalText: slot.originalText,
      fields: slot.fields,
      outcome:
        slot.outcome.kind === "status"
          ? slot.outcome
          : {
              kind: slot.outcome.kind,
              verdict: slot.outcome.verdict,
              candidates: slot.outcome.candidates.map((c) => ({
                score: c.score,
                fields: c.fields,
              })),
            },
    }));
  const equal =
    JSON.stringify(summarize(results[0]!)) ===
    JSON.stringify(summarize(results[1]!));
  const unfinished = results.some((check) =>
    check.references.some((slot) => slot.outcome.kind === "status"),
  );
  await writeFile(
    join(directory, "results.json"),
    JSON.stringify(
      {
        browser: browser.version,
        configuration: "diagnostic-cc0-parser-only",
        results,
        replayMisses: replay.misses(),
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      browser: browser.version,
      records: 50,
      equal,
      unfinished,
      replayMisses: replay.misses().length,
      presentation: "web and extension tab; native sidebar tested separately",
      aiReplay: false,
    }),
  );
  if (
    !equal ||
    unfinished ||
    results.some((r) => r.references.length !== 50) ||
    replay.misses().length
  )
    throw new Error("Diagnostic parity did not pass; see private results");
} catch (error) {
  await writeFile(
    join(directory, "failure.json"),
    JSON.stringify(
      {
        browser: browser?.version,
        reason: error instanceof Error ? error.message : String(error),
        replayMisses: replay.misses(),
      },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser?.close();
  await build?.remove();
  // Wait on the process group, not the pnpm wrapper: the wrapper may be gone
  // while Vite still runs.
  signalViteGroup("SIGTERM");
  const deadline = Date.now() + 5_000;
  while (viteGroupAlive() && Date.now() < deadline) await delay(100);
  if (viteGroupAlive()) signalViteGroup("SIGKILL");
  await service.stop();
  await replay.stop();
}
