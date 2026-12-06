// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rolldown } from "rolldown";

// #431: the host's upgradeUrl is the one switch for Plan offers. A host that
// sells no Plans passes none, and the Quota and History copy then states the
// fact and names no Plan or check pack, in EN and DE. With upgradeUrl, the
// offers stay as they were.
const offer = {
  en: /\bplans?\b|check pack/iu,
  de: /\bPl(?:a|ä)ne?\b|Prüfpaket/u,
};
const hostedUrl = "https://service.example/plan";

test("Quota and History copy offers Plans only with an upgrade link", async () => {
  const ui = new URL("../", import.meta.url);
  const src = (file) => JSON.stringify(new URL(`src/${file}`, ui).pathname);
  const i18n = new URL("../../i18n/", import.meta.url).pathname;
  const work = await mkdtemp(join(tmpdir(), "st-plan-offer-"));
  // CI runs this suite before `pnpm build`: compile the catalogs into the
  // temp dir, as the build would.
  const messages = join(work, "paraglide");
  await promisify(execFile)(
    join(i18n, "node_modules", ".bin", "paraglide-js"),
    [
      "compile",
      "--project",
      "./project.inlang",
      "--outdir",
      messages,
      "--strategy",
      "globalVariable",
      "baseLocale",
    ],
    { cwd: i18n },
  );
  const entry = join(work, "entry.tsx");
  await writeFile(
    entry,
    `import { renderToStaticMarkup } from "react-dom/server";
     import { createElement } from "react";
     import { m } from "@source-taster/i18n";
     import { setLocale } from "@source-taster/i18n/runtime";
     import { QuotaBalance, QuotaChoice, QuotaMeter } from ${src("quota-panel.tsx")};
     import { HistoryLockedNote, offerProblemKey, quotaChoiceText } from ${src("plan-offer.tsx")};
     export { m, setLocale, offerProblemKey, quotaChoiceText };
     const quota = (warning) => ({ granted: 10, remaining: warning === "exhausted" ? 0 : 2, reserved: 0, warning });
     const noop = () => {};
     export const surfaces = {
       "balance eighty": (upgradeUrl) => createElement(QuotaBalance, { quota: quota("eighty"), upgradeUrl }),
       "balance exhausted": (upgradeUrl) => createElement(QuotaBalance, { quota: quota("exhausted"), upgradeUrl }),
       "meter eighty": (upgradeUrl) => createElement(QuotaMeter, { quota: quota("eighty"), upgradeUrl }),
       "meter exhausted": (upgradeUrl) => createElement(QuotaMeter, { quota: quota("exhausted"), upgradeUrl }),
       "choice with checks left": (upgradeUrl) => createElement(QuotaChoice, { required: 3, available: 1, upgradeUrl, onFirst: noop, onDismiss: noop }),
       "choice with no checks left": (upgradeUrl) => createElement(QuotaChoice, { required: 3, available: 0, upgradeUrl, onFirst: noop, onDismiss: noop }),
       "history locked": (upgradeUrl) => createElement(HistoryLockedNote, { upgradeUrl }),
     };
     export const render = (surface, upgradeUrl) => renderToStaticMarkup(surfaces[surface](upgradeUrl));`,
  );
  const bundle = await rolldown({
    input: entry,
    cwd: new URL(".", ui).pathname,
    platform: "node",
    resolve: {
      alias: {
        "@source-taster/i18n/runtime": join(messages, "runtime.js"),
        "@source-taster/i18n": join(messages, "messages.js"),
      },
    },
    external: (id) => /^(react|react-dom)(\/|$)/u.test(id),
  });
  try {
    const { output } = await bundle.generate({ format: "esm" });
    const file = join(
      new URL(".", ui).pathname,
      "test",
      `.plan-offer-${process.pid}.mjs`,
    );
    await writeFile(file, output[0].code);
    try {
      const {
        m,
        setLocale,
        offerProblemKey,
        quotaChoiceText,
        surfaces,
        render,
      } = await import(pathToFileURL(file).href);
      // What each surface states, and what it offers where Plans are sold.
      const expected = {
        "balance eighty": [m.quota_warning_eighty_fact, m.quota_warning_eighty],
        "balance exhausted": [
          m.quota_warning_exhausted_fact,
          m.quota_warning_exhausted,
        ],
        "meter eighty": [m.quota_warning_eighty_fact, m.quota_warning_eighty],
        "meter exhausted": [
          m.quota_warning_exhausted_fact,
          m.quota_warning_exhausted,
        ],
        "choice with checks left": [
          () => m.quota_choice_body_fact({ required: "3", available: "1" }),
          () => m.quota_choice_body({ required: "3", available: "1" }),
        ],
        "choice with no checks left": [
          () => m.quota_choice_none_fact({ required: "3" }),
          () => m.quota_choice_none({ required: "3" }),
        ],
        "history locked": [
          m.problem_history_locked_fact,
          m.problem_history_locked,
        ],
      };
      assert.deepEqual(Object.keys(expected), Object.keys(surfaces));
      for (const language of ["en", "de"]) {
        setLocale(language, { reload: false });
        for (const [surface, [fact, offered]] of Object.entries(expected)) {
          const label = `${surface} (${language})`;
          const standalone = render(surface, undefined);
          assert.ok(standalone.includes(fact()), label);
          assert.doesNotMatch(standalone, offer[language], label);
          assert.doesNotMatch(standalone, /<a\b/u, label);
          const hosted = render(surface, hostedUrl);
          assert.ok(hosted.includes(offered()), label);
          assert.match(hosted, offer[language], label);
          assert.ok(hosted.includes(`href="${hostedUrl}"`), label);
        }
        // CheckWorkspace's counted strip and its server problems read the
        // same switch.
        for (const available of [0, 1]) {
          assert.doesNotMatch(
            quotaChoiceText(3, available, undefined),
            offer[language],
          );
          assert.match(
            quotaChoiceText(3, available, hostedUrl),
            offer[language],
          );
        }
        for (const key of [
          "problem_quota_insufficient",
          "problem_history_locked",
        ]) {
          assert.doesNotMatch(
            m[offerProblemKey(key, undefined)](),
            offer[language],
            key,
          );
          assert.equal(offerProblemKey(key, hostedUrl), key);
          assert.match(m[key](), offer[language], key);
        }
        assert.equal(
          offerProblemKey("problem_connection", undefined),
          "problem_connection",
        );
      }
    } finally {
      await rm(file, { force: true });
    }
  } finally {
    await bundle.close();
    await rm(work, { recursive: true, force: true });
  }
});
