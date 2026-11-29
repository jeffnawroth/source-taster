// SPDX-License-Identifier: AGPL-3.0-or-later
// The disposable synthetic deployment the ZAP baseline scans (ADR-0015, #266):
// the e2e topology (real web and worker processes, an owned database, the DOI
// fixtures) with the BUILT web app served by the API process itself, as in
// production, instead of the Vite dev server. No real data, no live provider,
// no credential. Usage: node scripts/zap-serve.ts <port> <ready-file>
// The ready file is written only after /health answers, and removed on exit.
import { rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { registerPreviewFixtures } from "../test/support/preview-fixtures.ts";
import { startDoiFixtures } from "../test/support/doi-fixtures.ts";
import { e2eClientLeaseMs } from "../test/support/e2e-lease.ts";
import { startTestService } from "../test/support/service.ts";

const [portArgument, readyArgument] = process.argv.slice(2);
const port = Number(portArgument);
if (!Number.isInteger(port) || port < 1 || !readyArgument)
  throw new Error("Usage: zap-serve.ts <port> <ready-file>");
const readyFile: string = readyArgument;
const webDirectory = fileURLToPath(new URL("../../web/dist", import.meta.url));
const fixtures = await startDoiFixtures();
const preview = await registerPreviewFixtures(fixtures, {
  bibliographic: undefined,
  web: false,
});
const service = await startTestService(port, 3000, {
  ...fixtures.env,
  ...preview.env,
  SOURCE_TASTER_CLIENT_LEASE_MS: String(e2eClientLeaseMs),
  SOURCE_TASTER_WEB_DIRECTORY: webDirectory,
});
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await rm(readyFile, { force: true });
  await service.stop();
  preview.release();
  await fixtures.stop();
  process.exit(code);
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
await writeFile(readyFile, `${service.apiUrl}\n`);
console.log(`zap target ready at ${service.apiUrl}`);
// Keep the event loop alive until a signal arrives.
setInterval(() => undefined, 60_000);
