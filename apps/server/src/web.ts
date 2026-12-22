import { operationalHealth } from "../ops/health.mjs";
import { assertRecoveryReleased } from "../ops/fence.mjs";
import {
  configurationSelection,
  mountConfigurations,
} from "./quality/protocol.ts";
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mountDataSubjectDelivery } from "./exports/data-subject.ts";
// The web process: serves the /v1 HTTP API and the Check event streams.

import { createAbuseLimiter } from "./abuse/limiter.ts";
import { loadOriginSettings } from "./abuse/origin.ts";
import { ConfigError } from "./config.ts";
import { activeExtraction } from "./ai/activation.ts";
import { isolatedExtractor } from "./documents/supervisor.ts";
import { createParser } from "@source-taster/core";
import { openWebsite } from "@source-taster/website/hosting";
import { serve } from "@hono/node-server";
import { hostedAuthority, mountInternalRoutes } from "./authority/hosted.ts";
import { createQueue } from "./checks/queue.ts";
import { listenForEvents } from "./checks/events.ts";
import { createCheckStore } from "./checks/store.ts";
import { runMain } from "./config.ts";
import { runtimeConfigurations } from "./quality/activation.ts";
import { createPrisma } from "./db/prisma.ts";
import { standaloneEntitlements } from "./entitlements.ts";
import { createApp } from "./http/app.ts";
import { mountMaintenanceNotice } from "./http/maintenance.ts";
import { mountWebShell } from "./http/web-shell.ts";
import { listenProxied } from "./http/proxy-peer.ts";

await runMain(async (config) => {
  // The publication gate is a pure artifact-and-input check and runs first, so
  // its refusal never depends on database reachability or credentials.
  const website = config.website
    ? await openWebsite(config.website.directory, config.website.mode)
    : undefined;
  await assertRecoveryReleased(config.databaseUrl);
  const db = createPrisma(config.databaseUrl);
  const boss = await createQueue(config.databaseUrl);
  const events = await listenForEvents(config.databaseUrl);
  const registry = runtimeConfigurations(config);
  const selection =
    config.mode === "hosted" && config.hosted && !config.launchProfile
      ? configurationSelection(config.hosted, registry, undefined, db)
      : undefined;
  const checks = createCheckStore(db, boss, {
    configuration: selection,
    settings: {
      contentRetentionMs: config.contentRetentionMs,
      clientLeaseMs: config.clientLeaseMs,
      claimMs: config.workerClaimMs,
    },
  });
  await checks.maintain();
  if (config.mode === "hosted" && !config.hosted)
    throw new ConfigError(
      "Hosted authority and abuse configuration are required.",
    );
  const authority =
    config.mode === "hosted" && config.hosted
      ? hostedAuthority(config.hosted, config.databaseUrl, checks)
      : undefined;
  // ADR-0030 waives Measured selection only. Hosted authority and ingress
  // controls remain mandatory for the public preview as for activation.
  const entrance =
    authority && config.hosted
      ? createAbuseLimiter(
          config.hosted,
          config.databaseUrl,
          loadOriginSettings(process.env.SOURCE_TASTER_ABUSE_ORIGIN_CONFIG),
        )
      : undefined;
  let maintaining = false;
  const maintenance = setInterval(() => {
    if (maintaining) return;
    maintaining = true;
    void checks
      .maintain()
      .catch(() =>
        console.error(JSON.stringify({ code: "lifecycle-maintenance-failed" })),
      )
      .finally(() => {
        maintaining = false;
      });
  }, 1000);
  const documentExtractor = isolatedExtractor(
    config.documentImage,
    config.documentLimits,
    { seccompProfile: config.documentSeccomp },
  );
  const app = createApp({
    hsts: config.hsts,
    historyConsentOrigin: config.hosted
      ? new URL(config.hosted.accountOrigin ?? config.hosted.serviceIssuer)
          .origin
      : undefined,
    entrance,
    structuring: createParser({ referenceLimit: config.referenceLimit }),
    extraction:
      selection || config.launchProfile ? undefined : await activeExtraction(),
    configuration: selection,
    events,
    heartbeatMs: config.sseHeartbeatMs,
    referenceLimit: config.referenceLimit,
    entitlements: authority?.entitlements ?? standaloneEntitlements,
    checks,
    documentExtractor,
    documentConcurrency: config.documentLimits.concurrency,
    documentInputBytes: config.documentLimits.inputBytes,
  });
  const health = await operationalHealth(config.databaseUrl);
  mountMaintenanceNotice(app);
  app.get("/health/live", (c) => c.json({ status: "alive" }));
  app.get("/health/ready", async (c) => {
    const ready = await health.ready();
    return c.json(
      { status: ready ? "ready" : "unavailable" },
      ready ? 200 : 503,
    );
  });
  if (authority && config.hosted) {
    mountInternalRoutes(app, authority);
    mountDataSubjectDelivery(app, config.hosted, checks);
    mountConfigurations(app, db, config.hosted, registry);
  }
  const webDirectory = process.env.SOURCE_TASTER_WEB_DIRECTORY;
  if (webDirectory)
    await mountWebShell(
      app,
      webDirectory,
      website ? process.env.SOURCE_TASTER_WEBSITE_HOST : undefined,
    );
  if (website) {
    // The website only answers what the API does not own (ADR-0020).
    const serveWebsite = website;
    app.get("*", async (c, next) => {
      if (/^\/(?:v\d+|health|internal)(?:\/|$)/.test(c.req.path)) return next();
      return serveWebsite(c.req.raw);
    });
  }
  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      // Behind the proxied ingress (#473) the TCP port is for in-container
      // health checks only: a TCP peer elsewhere would bypass the proxy.
      ...((config.doiPreview && config.mode !== "hosted") ||
      config.website?.mode === "preview" ||
      config.proxySocket
        ? { hostname: "127.0.0.1" }
        : {}),
    },
    ({ port }) => {
      console.log(`web listening on http://localhost:${port}`);
    },
  );
  const proxied = config.proxySocket
    ? await listenProxied(server, config.proxySocket)
    : undefined;

  const shutdown = () => {
    clearInterval(maintenance);
    server.close();
    proxied?.close();
    void Promise.all([
      documentExtractor.close?.(),
      boss.stop(),
      events.close(),
      db.$disconnect(),
      health.close(),
      authority?.close(),
      entrance?.close(),
    ]).finally(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
});
