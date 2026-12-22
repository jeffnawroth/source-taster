// SPDX-License-Identifier: AGPL-3.0-or-later
// The server program as the application image holds it (#515): its source, the
// identity file of the image build and the installed packages, but no `.git`
// and no private evidence.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDevelopmentProfile } from "@source-taster/core";
import { scoringRules } from "../../src/checks/scoring-rules.ts";
import { parseSearchSettings } from "../../src/config.ts";
import { measuredConfigurationId } from "../../src/quality/configuration.ts";
import type { GateConfiguration } from "../../src/quality/configuration-types.ts";

const server = fileURLToPath(new URL("../..", import.meta.url));
export const imageCommit = "a".repeat(40);
export const imageVerdictDigest = `sha256:${"b".repeat(64)}`;
export const syntheticEvidence = `sha256:${"e".repeat(64)}`;
export const configurationFileDigest = `sha256:${"c".repeat(64)}`;

/** A synthetic record of a passed measurement; no real measurement exists. */
export function syntheticRecord(
  configuration: GateConfiguration,
  build = { commit: imageCommit, verdictDigest: imageVerdictDigest },
) {
  const profile = createDevelopmentProfile(
    configuration.comparisonParameters ?? {},
  );
  return {
    format: "source-taster-qualification/1",
    verdictDigest: build.verdictDigest,
    configuration,
    summary: {
      id: measuredConfigurationId(
        { sha: build.commit, dirty: false },
        configurationFileDigest,
        configuration,
        null,
        null,
      ),
      codeVersion: build.commit,
      configurationDigest: configurationFileDigest,
      rulesVersion: scoringRules(profile).version as string,
      model: null as string | null,
      provider: null,
      comparisonParameters: profile,
      searchSettings: parseSearchSettings(
        JSON.stringify(configuration.searchSettings ?? {}),
      ),
      sources: configuration.enabledSources as string[],
      eligible: true,
      reasons: [] as string[],
      evidenceDigest: syntheticEvidence,
      checkedAt: "2026-12-22T00:00:00.000Z",
    },
  };
}

export function imageTree() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "st515-image-")));
  const directory = join(root, "apps/server");
  mkdirSync(directory, { recursive: true });
  for (const path of ["src", "ops", "package.json"])
    cpSync(join(server, path), join(directory, path), { recursive: true });
  symlinkSync(join(server, "node_modules"), join(directory, "node_modules"));
  writeFileSync(
    join(root, "build-identity.json"),
    JSON.stringify({
      format: "source-taster-build/1",
      commit: imageCommit,
      verdictDigest: imageVerdictDigest,
    }),
  );
  const recordPath = join(root, "qualification.json");
  return {
    root,
    directory,
    recordPath,
    /** Writes the record and returns the settings that name and pin it. */
    record(value: unknown) {
      const bytes = JSON.stringify(value);
      writeFileSync(recordPath, bytes);
      return {
        SOURCE_TASTER_QUALIFICATION_RECORD: recordPath,
        SOURCE_TASTER_QUALIFICATION_SHA256: createHash("sha256")
          .update(bytes)
          .digest("hex"),
      };
    },
    /** `loadConfig` as this tree's own program evaluates it, without git. */
    loadConfig(env: Record<string, string | undefined>) {
      const result = JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `const { loadConfig } = await import(${JSON.stringify(join(directory, "src/config.ts"))});
             try { console.log(JSON.stringify({ config: loadConfig() })); }
             catch (error) { console.log(JSON.stringify({ refused: error.name + ": " + error.message })); }`,
          ],
          {
            cwd: directory,
            env: { PATH: "/nonexistent", ...env },
            encoding: "utf8",
          },
        ),
      ) as { config?: Record<string, unknown>; refused?: string };
      return result;
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
