// SPDX-License-Identifier: AGPL-3.0-or-later
// #265: the shell's policy allows only same-origin scripts and connects only
// to the verification API and, in the hosted client, the configured service.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { reactAriaStyles, shellPolicy } from "../shell-csp.ts";

const directives = (policy: string) =>
  new Map(
    policy.split("; ").map((part) => {
      const [name, ...values] = part.split(" ");
      return [name, values.join(" ")] as const;
    }),
  );

const hash = (text: string) =>
  `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

void test("standalone policy is same-origin only, without inline or eval", () => {
  const policy = directives(shellPolicy({}));
  assert.equal(policy.get("default-src"), "'none'");
  assert.equal(policy.get("script-src"), "'self'");
  assert.equal(
    policy.get("style-src"),
    ["'self'", ...Object.values(reactAriaStyles).map(hash)].join(" "),
  );
  assert.equal(policy.get("connect-src"), "'self'");
  assert.equal(policy.get("base-uri"), "'none'");
  assert.equal(policy.get("object-src"), "'none'");
  assert.doesNotMatch(shellPolicy({}), /unsafe|https?:|data:|blob:|\*/);
});

void test("hosted policy adds exactly the service origin to connect-src", () => {
  const policy = directives(
    shellPolicy({
      VITE_SOURCE_TASTER_MODE: "hosted",
      VITE_SOURCE_TASTER_SERVICE_URL: "https://service.example.test/base/",
    }),
  );
  assert.equal(
    policy.get("connect-src"),
    "'self' https://service.example.test",
  );
  assert.equal(policy.get("script-src"), "'self'");
});

void test("a hosted build without a valid service URL is refused", () => {
  assert.throws(() => shellPolicy({ VITE_SOURCE_TASTER_MODE: "hosted" }));
  assert.throws(() =>
    shellPolicy({
      VITE_SOURCE_TASTER_MODE: "hosted",
      VITE_SOURCE_TASTER_SERVICE_URL: "javascript:alert(1)",
    }),
  );
});

void test("the hashed styles are the ones the installed React Aria inserts", async () => {
  const ui = createRequire(
    new URL("../../../packages/ui/package.json", import.meta.url),
  );
  const ariaComponents = createRequire(ui.resolve("react-aria-components"));
  const aria = dirname(ariaComponents.resolve("react-aria/package.json"));
  const source = (file: string) =>
    readFile(join(aria, "dist/private", file), "utf8");
  // The dist writes each text as a template literal and trims it.
  const literal = (text: string) => `\n${text}`;
  // usePress interpolates its attribute name; resolve it before comparing.
  const press = await source("interactions/usePress.mjs");
  const attribute = /var\$PRESSABLE_ATTRIBUTE = '([^']+)'/.exec(press)?.[1];
  assert.ok(
    press
      .replace(/\$\{[^}]*var\$PRESSABLE_ATTRIBUTE\}/, attribute ?? "")
      .includes(literal(reactAriaStyles.pressable)),
  );
  assert.ok(
    (await source("overlays/usePreventScroll.mjs")).includes(
      literal(reactAriaStyles.preventScroll),
    ),
  );
});
