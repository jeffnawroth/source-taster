// SPDX-License-Identifier: AGPL-3.0-or-later
// Quality gate operator entry (#94, ADR-0006/0025). Reads the private dataset
// location, replays recorded Data source responses, writes a write-once
// measurement log or calibration record there and publishes nothing.
//
//   pnpm quality:gate measure --root <private> --configuration <file.json> [--extraction <module>] [--port 4202]
//   pnpm quality:gate calibrate --root <private> --grid <file.json> [--configuration <file.json>] [--extraction <module>] [--port 4202]
//   pnpm quality:gate diagnose --root <private> --configuration <file.json> [--port 4202]
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const usage = [
  "Usage: pnpm quality:gate measure --root <private-location> --configuration <file.json> [--extraction <module>] [--port <port>]",
  "       pnpm quality:gate calibrate --root <private-location> --grid <file.json> [--configuration <file.json>] [--extraction <module>] [--port <port>]",
  "       pnpm quality:gate diagnose --root <private-location> --configuration <file.json> [--port <port>]",
].join("\n");

function refuse(message?: string): never {
  console.error([message, usage].filter(Boolean).join("\n"));
  process.exit(64);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string" },
      configuration: { type: "string" },
      grid: { type: "string" },
      extraction: { type: "string" },
      port: { type: "string", default: "4202" },
    },
  });
} catch (error) {
  refuse((error as Error).message);
}
const { positionals, values } = parsed;
const [command] = positionals;
if (
  positionals.length !== 1 ||
  (command !== "measure" && command !== "calibrate" && command !== "diagnose")
)
  refuse();
if (!values.root) refuse("--root is required.");
if (command !== "calibrate" && !values.configuration)
  refuse("--configuration is required.");
if (command === "calibrate" && !values.grid) refuse("--grid is required.");
const port = Number(values.port);
if (!Number.isInteger(port) || port <= 0 || port > 65535)
  refuse("--port must be a TCP port.");

if (
  command === "diagnose" &&
  (values.extraction !== undefined || values.grid !== undefined)
)
  refuse("Development diagnostics use the parser and one configuration.");

const { loadExtraction, resolveConfiguration } =
  await import("./quality/configuration.ts");
const { calibrate, diagnoseDevelopment, measureConfiguration } =
  await import("./quality/runner.ts");
const extraction =
  command !== "diagnose" && values.extraction
    ? await loadExtraction(values.extraction)
    : undefined;

if (command === "measure") {
  const configuration = await resolveConfiguration(
    values.configuration!,
    extraction?.model ?? null,
    extraction?.configuration ?? null,
  );
  const result = await measureConfiguration({
    root: values.root,
    configuration,
    extraction,
    port,
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.decision.releasable) process.exitCode = 78;
} else if (command === "calibrate") {
  const grid = JSON.parse(await readFile(values.grid!, "utf8")) as {
    axes: Record<string, number[]>;
  };
  const configuration = values.configuration
    ? await resolveConfiguration(
        values.configuration,
        extraction?.model ?? null,
        extraction?.configuration ?? null,
      )
    : undefined;
  if (configuration?.calibration)
    refuse("A calibration configuration must not name a calibration record.");
  const result = await calibrate({
    root: values.root,
    grid,
    configuration,
    extraction,
    port,
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.selected) process.exitCode = 78;
} else {
  const { HeldOutDiagnosticError } = await import("./quality/dataset.ts");
  try {
    const result = await diagnoseDevelopment({
      root: values.root,
      configurationFile: values.configuration!,
      port,
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.replayMisses || result.invalidRecords) process.exitCode = 78;
  } catch (error) {
    refuse(
      error instanceof HeldOutDiagnosticError
        ? error.message
        : "Development diagnostics failed. Check the private Development set, configuration and local replay service.",
    );
  }
}
