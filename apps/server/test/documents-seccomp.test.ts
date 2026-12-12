// SPDX-License-Identifier: AGPL-3.0-or-later
// #462: the single-host stack pins the extraction seccomp profile instead of
// relying on whichever default the host's Docker ships.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { isolatedExtractor } from "../src/documents/supervisor.ts";
import {
  ExtractionFailed,
  defaultExtractionLimits,
} from "../src/documents/extraction.ts";

const shippedProfile = new URL(
  "../../../deploy/single-host/extractor-seccomp.json",
  import.meta.url,
).pathname;
let image: string;
let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "st462-seccomp-"));
  const context = join(scratch, "context");
  const base = (
    await readFile(new URL("../extractor.Dockerfile", import.meta.url), "utf8")
  ).match(/^FROM .+$/m)![0];
  await cp(
    new URL("./support/extraction-probe.mjs", import.meta.url),
    join(context, "probe.mjs"),
  );
  await writeFile(
    join(context, "Dockerfile"),
    `${base}\nCOPY probe.mjs /probe.mjs\nENTRYPOINT ["node", "/probe.mjs"]\n`,
  );
  image = (
    await promisify(execFile)("docker", ["build", "--quiet", context], {
      timeout: 30000,
    })
  ).stdout.trim();
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});
const limits = {
  ...defaultExtractionLimits,
  memoryBytes: 128 * 1024 * 1024,
  concurrency: 1,
  timeoutMs: 10000,
};
const probe = new TextEncoder().encode("%PDF-1.4\ninspect");

it("runs extraction under the shipped seccomp profile with every other boundary intact", async () => {
  const extractor = isolatedExtractor(image, limits, {
    seccompProfile: shippedProfile,
  });
  try {
    const result = await extractor.extract(
      "pdf",
      probe,
      new AbortController().signal,
    );
    expect(JSON.parse(result.text)).toMatchObject({
      uid: 65534,
      internetDenied: true,
      hostSocketDenied: true,
      unprivileged: true,
    });
  } finally {
    await extractor.close?.();
  }
});

it("applies the configured profile: a profile that allows no system call stops extraction", async () => {
  const denyAll = join(scratch, "deny-all.json");
  await writeFile(
    denyAll,
    JSON.stringify({ defaultAction: "SCMP_ACT_ERRNO", syscalls: [] }),
  );
  const extractor = isolatedExtractor(image, limits, {
    seccompProfile: denyAll,
  });
  try {
    await expect(
      extractor.extract("pdf", probe, new AbortController().signal),
    ).rejects.toBeInstanceOf(ExtractionFailed);
  } finally {
    await extractor.close?.();
  }
});

const standalone = {
  SOURCE_TASTER_MODE: "standalone",
  DATABASE_URL: "postgres://user:pass@127.0.0.1:1/db",
};
it("reads the extraction seccomp profile from an absolute path only", () => {
  expect(
    loadConfig({
      ...standalone,
      SOURCE_TASTER_DOCUMENT_SECCOMP: shippedProfile,
    }).documentSeccomp,
  ).toBe(shippedProfile);
  expect(loadConfig(standalone).documentSeccomp).toBeUndefined();
  expect(() =>
    loadConfig({
      ...standalone,
      SOURCE_TASTER_DOCUMENT_SECCOMP: "extractor-seccomp.json",
    }),
  ).toThrow("Document extraction seccomp profile must be an absolute path.");
});
