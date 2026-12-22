// SPDX-License-Identifier: AGPL-3.0-or-later
// Public #102 phase: the real verification web/worker processes on owned real
// PostgreSQL with the PRIVATE service replaced only at its external HTTP edge
// (JWKS, current Account authority, Quota journal) and a signer that plays the
// private service's Owner-deletion call. This is not both-program proof.
import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { setupDatabase } from "../../scripts/db-setup.ts";
import { startDoiFixtures } from "./doi-fixtures.ts";
import { testDatabase } from "./processes.ts";
import { withOrphanGuard } from "./orphan-guard.ts";

export const apiPort = Number(process.env.SOURCE_TASTER_TEST_API_PORT ?? 4901);
export const servicePort = Number(
  process.env.SOURCE_TASTER_TEST_SERVICE_PORT ?? 4902,
);
const quota = {
  consumed: 0,
  remaining: 20,
  granted: 20,
  reserved: 0,
  warning: "none",
  grants: [],
  features: ["check"],
};
const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export interface AccountIdentity {
  accountId: string;
  ownerId: string;
  sessionId: string;
}
export function newAccount(): AccountIdentity {
  return {
    accountId: randomUUID(),
    ownerId: randomUUID(),
    sessionId: randomUUID(),
  };
}

/** A Guest the way the private service binds one: context, Guest id and Owner. */
export interface GuestIdentity {
  sub: string;
  ownerId: string;
  guestContextId: string;
  guestId: string;
  client?: "web" | "extension";
}
export function newGuest(guestId: string = randomUUID()): GuestIdentity {
  return {
    sub: randomUUID(),
    ownerId: randomUUID(),
    guestContextId: randomUUID(),
    guestId,
  };
}

export interface ServiceRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}
export interface ServiceReply {
  status: number;
  headers?: Record<string, string | string[]>;
  body?: unknown;
}
export async function startAccountApi(
  options: {
    worker?: boolean;
    /** ADR-0030: run the deployable web/worker entrypoints, with a fake service HTTP edge. */
    runtimePreview?: boolean;
    /**
     * #515: run the deployable entrypoints of this image tree in hosted mode
     * with a qualification record. No git is reachable, and none of the
     * record's settings are given; `env` names the record.
     */
    measured?: { directory: string; env: Record<string, string> };
    apiPort?: number;
    servicePort?: number;
    database?: { adminUrl: string; appUrl: string };
    maintainOnStart?: boolean;
    /** A built web app (apps/web) to serve at `/`, as `SOURCE_TASTER_WEB_DIRECTORY` does. */
    webDirectory?: string;
    /** Search settings patch, as `SOURCE_TASTER_SEARCH_SETTINGS` carries it.
     * Settings are a bibliographic development-preview surface only, so this
     * also turns that loopback preview on. */
    searchSettings?: Record<string, unknown>;
    /** Extra private-service behavior at the HTTP edge; consulted before the built-ins. */
    service?: (
      request: ServiceRequest,
      api: {
        token(account: AccountIdentity): string;
        guestToken(guest: GuestIdentity): string;
      },
    ) => Promise<ServiceReply | undefined> | ServiceReply | undefined;
  } = {},
) {
  const entrypoints = options.runtimePreview || options.measured !== undefined;
  if (
    !options.database &&
    (!process.env.DATABASE_ADMIN_URL || !process.env.DATABASE_TEST_URL)
  )
    throw new Error("#102 needs its explicitly owned PostgreSQL URLs");
  const { adminUrl, appUrl } = options.database ?? testDatabase();
  const owned = new URL(appUrl);
  const directory = await mkdtemp(join(tmpdir(), "st102-api-"));
  const issuer = `http://127.0.0.1:${options.servicePort ?? servicePort}`;
  const audience = `http://127.0.0.1:${options.apiPort ?? apiPort}`;
  let now = Date.now();
  const access = generateKeyPairSync("ed25519");
  const peer = generateKeyPairSync("ed25519");
  const own = generateKeyPairSync("ed25519");
  const jwk = (key: KeyObject, kid: string) => ({
    ...key.export({ format: "jwk" }),
    kid,
    alg: "EdDSA",
    use: "sig",
  });
  const authPath = join(directory, "authority.json");
  await writeFile(
    authPath,
    JSON.stringify({
      serviceOrigin: issuer,
      serviceIssuer: issuer,
      verificationAudience: audience,
      assertionIssuer: audience,
      internalKey: {
        kid: "st102-verification",
        pem: own.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      },
      serviceInternalJwks: { keys: [jwk(peer.publicKey, "st102-service")] },
    }),
    { mode: 0o600 },
  );

  const originPath = join(directory, "origin.json");
  if (entrypoints)
    await writeFile(
      originPath,
      JSON.stringify({
        ipv4Prefix: 32,
        ipv6Prefix: 64,
        keys: [
          {
            id: "preview",
            secret: "13".repeat(32),
            from: 0,
            until: 9000000000000,
          },
        ],
      }),
      { mode: 0o600 },
    );

  // --- the private service, at its HTTP edge only -----------------------------
  const state = {
    /** What the (fake) private service answers for current Account authority. */
    allowed: true,
    authorityVersion: 1,
    authorityCalls: [] as { kind: string; permission: string }[],
    quota: {
      ...quota,
      history: {
        extendedUntil: null as string | null,
        authorityVersion: 1,
        settingsVersion: 0,
        freeHistoryChecks: 5,
        freeHistoryDays: 30,
        paidHistoryDays: 90,
      },
    },
    quotaCalls: [] as { path: string; body: Record<string, unknown> }[],
  };
  let hold: { kind: string; arrived(): void; wait: Promise<void> } | undefined;
  const signed = (
    claims: Record<string, unknown>,
    typ: string,
    key: KeyObject,
    kid: string,
  ) => {
    const message = `${b64({ alg: "EdDSA", typ, kid })}.${b64(claims)}`;
    return `${message}.${sign(null, Buffer.from(message), key).toString("base64url")}`;
  };
  /** An access token: the shared timing, issuer and audience, plus what differs per purpose. */
  const accessToken = (
    purpose: "account-access" | "guest-access",
    identity: Record<string, unknown>,
  ) =>
    signed(
      {
        iat: Math.floor(now / 1000),
        nbf: Math.floor(now / 1000),
        exp: Math.floor(now / 1000) + 300,
        iss: issuer,
        aud: audience,
        purpose,
        ...identity,
        jti: randomUUID(),
      },
      "at+jwt",
      access.privateKey,
      "st102-access",
    );
  const tokenFor = (account: AccountIdentity) =>
    accessToken("account-access", {
      sub: account.accountId,
      ownerId: account.ownerId,
      sessionId: account.sessionId,
    });
  const guestTokenFor = (guest: GuestIdentity) =>
    accessToken("guest-access", {
      sub: guest.sub,
      ownerId: guest.ownerId,
      guestContextId: guest.guestContextId,
      guestId: guest.guestId,
      client: guest.client ?? "web",
    });
  const service: Server = createServer((req, res) => {
    void (async () => {
      let text = "";
      for await (const chunk of req) text += String(chunk);
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      const extra = await options.service?.(
        {
          method: req.method ?? "GET",
          url: req.url ?? "/",
          headers: req.headers,
          body,
        },
        {
          token: (account) => tokenFor(account),
          guestToken: (guest) => guestTokenFor(guest),
        },
      );
      if (extra) {
        for (const [name, value] of Object.entries(extra.headers ?? {}))
          res.setHeader(name, value);
        res.statusCode = extra.status;
        return void res.end(
          extra.body === undefined ? "" : JSON.stringify(extra.body),
        );
      }
      res.setHeader("content-type", "application/json");
      if (entrypoints && req.url === "/internal/abuse/policy") {
        const budget = { limit: 1000, windowMs: 60000 };
        const budgets = {
          principal: { free: budget },
          guest: budget,
          allGuests: budget,
          origin: budget,
        };
        return void res.end(
          JSON.stringify({
            version: "preview-test",
            cacheMs: 1000,
            public: budgets,
            shared: budgets,
          }),
        );
      }
      if (entrypoints && req.url === "/internal/abuse/entrances")
        return void res.end(
          JSON.stringify({
            allowed: true,
            policyVersion: "preview-test",
            planId: "free",
          }),
        );
      if (req.url === "/.well-known/jwks.json")
        return void res.end(
          JSON.stringify({ keys: [jwk(access.publicKey, "st102-access")] }),
        );
      if (req.url === "/internal/account-authority") {
        state.authorityCalls.push({
          kind: String(body.kind),
          permission: String(body.permission),
        });
        if (hold && body.kind === hold.kind) {
          const held = hold;
          hold = undefined;
          held.arrived();
          await held.wait;
        }
        return void res.end(
          JSON.stringify(
            state.allowed
              ? { allowed: true, version: state.authorityVersion }
              : { allowed: false, reason: "revoked" },
          ),
        );
      }
      if (req.url?.startsWith("/internal/quota/")) {
        state.quotaCalls.push({ path: req.url, body });
        const slots = (body.slots as unknown[] | undefined)?.length ?? 0;
        if (req.url.endsWith("/reserve") && slots > state.quota.remaining)
          return void res.end(
            JSON.stringify({
              outcome: "insufficient",
              available: state.quota.remaining,
              required: slots,
              quota: state.quota,
            }),
          );
        return void res.end(
          JSON.stringify(
            req.url.endsWith("/snapshot")
              ? { outcome: "granted", quota: state.quota }
              : req.url.endsWith("/reserve")
                ? {
                    outcome: "reserved",
                    free: [],
                    reserved: slots,
                    quota: state.quota,
                  }
                : req.url.endsWith("/settle")
                  ? { outcome: "debited" }
                  : { released: 0 },
          ),
        );
      }
      res.statusCode = 404;
      res.end("{}");
    })().catch(() => {
      res.statusCode = 500;
      res.end("{}");
    });
  });
  service.listen(options.servicePort ?? servicePort, "127.0.0.1");
  await once(service, "listening");

  const fixtures = await startDoiFixtures();
  // The replayed endpoints only: a measured runtime refuses preview settings.
  const { SOURCE_TASTER_DOI_PREVIEW: doiPreview, ...endpoints } = fixtures.env;
  const sources = options.measured
    ? {
        ...endpoints,
        ...Object.fromEntries(
          ["OPENALEX", "OPENLIBRARY", "GOOGLEBOOKS"].map((name) => [
            `SOURCE_TASTER_${name}_BASE_URL`,
            endpoints.SOURCE_TASTER_CROSSREF_BASE_URL,
          ]),
        ),
      }
    : { ...endpoints, SOURCE_TASTER_DOI_PREVIEW: doiPreview };
  const children: ChildProcess[] = [];
  const stopChild = async (child: ChildProcess) => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
  };
  async function launch(args: string[] = []) {
    const child = spawn(
      process.execPath,
      entrypoints
        ? [args[0] === "worker" ? "src/worker.ts" : "src/web.ts"]
        : ["test/support/guest-process.ts", ...args],
      {
        cwd: options.measured?.directory ?? new URL("../..", import.meta.url),
        env: withOrphanGuard({
          PATH: options.measured ? "/nonexistent" : process.env.PATH,
          NODE_ENV: "test",
          TEST_CLOCK: String(now),
          DATABASE_URL: appUrl,
          SOURCE_TASTER_PORT: String(options.apiPort ?? apiPort),
          SOURCE_TASTER_AUTH_CONFIG: authPath,
          // Browser suites observe a Check while it runs; the fixtures answer at once.
          ...(options.measured
            ? {}
            : { SOURCE_TASTER_PLACEHOLDER_DELAY_MS: "500" }),
          ...(options.maintainOnStart
            ? { SOURCE_TASTER_TEST_MAINTAIN_ON_START: "1" }
            : {}),
          ...(options.webDirectory
            ? { SOURCE_TASTER_WEB_DIRECTORY: options.webDirectory }
            : {}),
          ...(options.searchSettings
            ? {
                SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
                SOURCE_TASTER_SEARCH_SETTINGS: JSON.stringify(
                  options.searchSettings,
                ),
              }
            : {}),
          ...sources,
          ...(options.measured
            ? {
                SOURCE_TASTER_MODE: "hosted",
                SOURCE_TASTER_ABUSE_ORIGIN_CONFIG: originPath,
                SOURCE_TASTER_HSTS: "enabled",
                ...options.measured.env,
              }
            : {}),
          ...(options.runtimePreview
            ? {
                SOURCE_TASTER_MODE: "hosted",
                SOURCE_TASTER_LAUNCH_PROFILE: "public-preview",
                SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
                SOURCE_TASTER_ABUSE_ORIGIN_CONFIG: originPath,
                SOURCE_TASTER_HSTS: "enabled",
                SOURCE_TASTER_PLACEHOLDER_DELAY_MS: "0",
              }
            : {}),
        }),
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    children.push(child);
    let output = "";
    child.stdout!.on("data", (b) => (output += String(b)));
    child.stderr!.on("data", (b) => (output += String(b)));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Verification startup timeout: ${output}`)),
        30000,
      );
      child.once("exit", () => {
        clearTimeout(timer);
        reject(new Error(output));
      });
      if (entrypoints)
        child.stdout!.on("data", () => {
          if (
            output.includes(
              args[0] === "worker"
                ? '"code":"worker-started"'
                : "web listening",
            )
          ) {
            clearTimeout(timer);
            resolve();
          }
        });
      child.on("message", (m: { ready?: boolean }) => {
        if (m.ready) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    return child;
  }
  let web: ChildProcess | undefined;
  let worker: ChildProcess | undefined;
  const stop = async () => {
    await Promise.all(children.map(stopChild));
    service.closeAllConnections();
    await new Promise<void>((r) => service.close(() => r()));
    await fixtures.stop();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      await admin.query(
        `DROP DATABASE IF EXISTS ${admin.escapeIdentifier(owned.pathname.slice(1))} WITH (FORCE)`,
      );
      await admin.query(
        `DROP ROLE IF EXISTS ${admin.escapeIdentifier(owned.username)}`,
      );
    } finally {
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    }
  };
  try {
    if (!options.database) await setupDatabase(adminUrl, appUrl);
    web = await launch();
    if (options.worker) worker = await launch(["worker"]);
  } catch (error) {
    await stop();
    throw error;
  }

  const apiUrl = audience;
  return {
    apiUrl,
    now: () => now,
    adminUrl,
    appUrl,
    advance: async (ms: number) => {
      const target = now + ms;
      while (now < target) {
        const rollover =
          (Math.floor((now + 30_000) / 86_400_000) + 1) * 86_400_000 - 30_000;
        now = Math.min(target, rollover);
        await Promise.all(
          children
            .filter((c) => c.exitCode === null && c.signalCode === null)
            .map(
              (child) =>
                new Promise<void>((resolve, reject) => {
                  const id = Math.random();
                  const receive = (message: {
                    id?: number;
                    error?: boolean;
                  }) => {
                    if (message.id === id) {
                      child.off("message", receive);
                      if (message.error)
                        reject(new Error("clock-maintenance-failed"));
                      else resolve();
                    }
                  };
                  child.on("message", receive);
                  child.send({ now, id, maintain: true });
                }),
            ),
        );
      }
    },
    serviceUrl: issuer,
    state,
    fixtures,
    /** A five-minute Account access token the way the private service issues it. */
    token: tokenFor,
    /** A five-minute Guest access token the way the private service issues it. */
    guestToken: guestTokenFor,
    /** The private service's signed `DELETE /internal/owners/{id}` assertion. */
    deleteOwner: (
      ownerId: string,
      override: {
        purpose?: string;
        path?: string;
        method?: string;
        unsigned?: boolean;
      } = {},
    ) => {
      const path = `/internal/owners/${ownerId}`;
      const seconds = Math.floor(now / 1000);
      const claims = {
        iss: issuer,
        aud: audience,
        purpose: override.purpose ?? "owner-deletion",
        iat: seconds,
        nbf: seconds,
        exp: seconds + 30,
        jti: randomUUID(),
        method: override.method ?? "DELETE",
        path: override.path ?? path,
        bodyHash: createHash("sha256").update("").digest("base64url"),
      };
      return fetch(`${apiUrl}${path}`, {
        method: "DELETE",
        headers: override.unsigned
          ? {}
          : {
              authorization: `Bearer ${signed(claims, "service+jwt", peer.privateKey, "st102-service")}`,
            },
      });
    },
    /** Signed private-service invalidation; Account/Plan versions share this Owner fence. */
    invalidateOwner: (account: AccountIdentity, version: number) => {
      state.authorityVersion = version;
      const path = "/internal/guest-authority/invalidate";
      const body = JSON.stringify({
        ownerId: account.ownerId,
        actorId: account.accountId,
        version,
        cancelWork: false,
      });
      const seconds = Math.floor(now / 1000);
      const claims = {
        iss: issuer,
        aud: audience,
        purpose: "authority-invalidation",
        iat: seconds,
        nbf: seconds,
        exp: seconds + 30,
        jti: randomUUID(),
        method: "POST",
        path,
        bodyHash: createHash("sha256").update(body).digest("base64url"),
      };
      return fetch(`${apiUrl}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${signed(claims, "service+jwt", peer.privateKey, "st102-service")}`,
          "content-type": "application/json",
        },
        body,
      });
    },
    /** Hold the next Account authority call of this kind until released. */
    holdAuthority: (kind: "request" | "work") => {
      let arrived!: () => void, release!: () => void;
      const arrival = new Promise<void>((r) => (arrived = r));
      const wait = new Promise<void>((r) => (release = r));
      hold = { kind, arrived, wait };
      return { arrived: arrival, release };
    },
    startWorker: async () => {
      worker ??= await launch(["worker"]);
    },
    restartWorker: async () => {
      if (worker) await stopChild(worker);
      worker = await launch(["worker"]);
    },
    /** The Operator's service asks which Measured configurations this program offers. */
    inspectConfigurations: () => {
      const path = "/internal/configuration/inspect";
      const body = JSON.stringify({ action: "list" });
      const seconds = Math.floor(now / 1000);
      const claims = {
        iss: issuer,
        aud: audience,
        purpose: "configuration-authority",
        iat: seconds,
        nbf: seconds,
        exp: seconds + 30,
        jti: randomUUID(),
        method: "POST",
        path,
        bodyHash: createHash("sha256").update(body).digest("base64url"),
      };
      return fetch(`${apiUrl}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${signed(claims, "service+jwt", peer.privateKey, "st102-service")}`,
          "content-type": "application/json",
        },
        body,
      });
    },
    restartWeb: async () => {
      if (web) await stopChild(web);
      web = await launch();
    },
    /** Owned database connection for storage-level evidence only. */
    database: async () => {
      const client = new pg.Client({ connectionString: appUrl });
      await client.connect();
      return client;
    },
    stop,
  };
}
