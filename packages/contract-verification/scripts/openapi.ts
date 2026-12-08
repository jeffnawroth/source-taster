// SPDX-License-Identifier: AGPL-3.0-or-later OR MIT
import { writeFile } from "node:fs/promises";
import { OpenAPIHono } from "@hono/zod-openapi";
import {
  downloadDataSubject,
  acknowledgeDataSubject,
} from "../src/data-subject-routes.ts";
const routes = await import("../src/routes.ts");
const app = new OpenAPIHono();
const { exportReferences } = await import("../src/export-routes.ts");
const { createReport, getReport, downloadReport, cancelReport } =
  await import("../src/report-routes.ts");
const { renderBibliography } = await import("../src/bibliography-routes.ts");
const { structureDocument, getDocumentSettings, structureText } =
  await import("../src/document-routes.ts");
for (const route of [
  downloadDataSubject,
  acknowledgeDataSubject,
  structureText,
  structureDocument,
  getDocumentSettings,
  renderBibliography,
  exportReferences,
  createReport,
  getReport,
  downloadReport,
  cancelReport,
  routes.setManualOverride,
  routes.importReferences,
  routes.saveFields,
  routes.recheckReference,
  routes.editReferenceList,
  routes.editSelection,
  routes.previewSelection,
  routes.cancelCheck,
  routes.renewCheckLease,
  routes.createCheck,
  routes.getCheck,
  routes.getQuota,
  routes.getHistoryConsent,
  routes.setHistoryConsent,
  routes.getHistory,
  routes.setHistory,
  routes.deleteHistory,
  routes.restartHistory,
  routes.streamCheckEvents,
])
  app.openAPIRegistry.registerPath(route);
await writeFile(
  new URL("../openapi.json", import.meta.url),
  JSON.stringify(
    app.getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "Source Taster verification API", version: "1" },
    }),
    null,
    2,
  ) + "\n",
);
