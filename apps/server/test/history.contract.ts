// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CheckResponse,
  HistoryResponse,
  HistoryConsentResponse,
} from "@source-taster/contract-verification/v2";
import { ReportResponse } from "@source-taster/contract-verification/report";
import { backup } from "./support/backup.ts";
import { afterEach, expect, test } from "vitest";
import {
  startAccountApi,
  newAccount,
  newGuest,
} from "./support/account-api.ts";
const checkData = async (response: Response) =>
  CheckResponse.parse(await response.json()).data;
const historyData = async (response: Response) =>
  HistoryResponse.parse(await response.json()).data;
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop();
});
test("History is off until the Account opts in, then keeps and deletes an ended Check", async () => {
  const api = await startAccountApi({ worker: true });
  cleanup.push(api.stop);
  const account = newAccount();
  const request = (path: string, method = "GET", body?: unknown) =>
    fetch(`${api.apiUrl}/v2/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${api.token(account)}`,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const off = await request("history");
  expect(off.status).toBe(200);
  expect(await historyData(off)).toEqual({ enabled: false, entries: [] });
  expect((await request("history", "PUT", { enabled: true })).status).toBe(200);
  const created = await request("checks", "POST", {
    references: [
      {
        originalText: "A retained Reference",
        fields: { DOI: "10.1038/nphys1170" },
      },
    ],
  });
  expect(created.status).toBe(201);
  const id = (await checkData(created)).id;
  await expect
    .poll(
      async () => (await historyData(await request("history"))).entries.length,
    )
    .toBe(1);
  expect(
    (await historyData(await request("history"))).entries[0]!,
  ).toMatchObject({ id, locked: false });
  expect((await request(`history/${id}`, "DELETE")).status).toBe(200);
  expect((await request(`checks/${id}`)).status).toBe(410);
  expect((await historyData(await request("history"))).entries).toEqual([]);
});

const DAY = 86_400_000;
async function historyApi(options: Parameters<typeof startAccountApi>[0] = {}) {
  const api = await startAccountApi({ worker: true, ...options });
  cleanup.push(api.stop);
  const account = newAccount();
  const request = (
    path: string,
    method = "GET",
    body?: unknown,
    identity = account,
  ) =>
    fetch(`${api.apiUrl}/v2/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${api.token(identity)}`,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const history = async () => {
    const r = await request("history");
    expect(r.status).toBe(200);
    return historyData(r);
  };
  const create = async (text = "History original") => {
    const r = await request("checks", "POST", {
      references: [
        { originalText: text, fields: { DOI: "10.1038/nphys1170" } },
      ],
    });
    expect(r.status).toBe(201);
    const check = await checkData(r);
    await expect
      .poll(
        async () =>
          (await checkData(await request(`checks/${check.id}`))).state,
        { timeout: 15000 },
      )
      .toBe("ended");
    return check.id;
  };
  const paid = () => {
    api.state.quota.features = ["check", "extended-history"];
    api.state.quota.history.extendedUntil = new Date(
      api.now() + 120 * DAY,
    ).toISOString();
  };
  return { api, account, request, history, create, paid };
}

test("content-free consent isolates Accounts and completes withdrawal without Quota or Check metadata", async () => {
  let unavailable = false;
  const { api, request, create } = await historyApi({
    service: (req) =>
      unavailable && req.url === "/internal/quota/snapshot"
        ? { status: 503 }
        : undefined,
  });
  const consent = async (
    method = "GET",
    body?: unknown,
    identity?: ReturnType<typeof newAccount>,
  ) => {
    const response = await request("history/consent", method, body, identity);
    expect(response.status).toBe(200);
    const json: unknown = await response.json();
    return HistoryConsentResponse.parse(json).data;
  };
  const before = api.state.quotaCalls.length;
  expect(await consent()).toEqual({ enabled: false });
  expect(await consent("PUT", { enabled: true })).toEqual({ enabled: true });
  expect(await consent("GET", undefined, newAccount())).toEqual({
    enabled: false,
  });
  expect(api.state.quotaCalls).toHaveLength(before);
  const id = await create(
    "Private History title must stay in the checking program",
  );
  unavailable = true;
  // The ended Check may still settle its Quota after this point; only calls
  // that are not that Check's own settlement belong to the consent routes.
  const unrelated = () =>
    api.state.quotaCalls.filter((call) => call.body.checkId !== id);
  const settled = unrelated().length;
  expect(await consent()).toEqual({ enabled: true });
  expect(await consent("PUT", { enabled: false })).toEqual({ enabled: false });
  expect(await consent()).toEqual({ enabled: false });
  expect(unrelated()).toHaveLength(settled);
  unavailable = false;
  expect((await request(`checks/${id}`)).status).toBe(410);
  expect(
    (await request("history/consent", "PUT", { enabled: true, entries: [] }))
      .status,
  ).toBe(400);
  api.state.allowed = false;
  expect((await request("history/consent")).status).toBe(403);
});

test("content-free consent permits only the configured Account origin and Account Bearer authority", async () => {
  const { api, account, request } = await historyApi();
  const endpoint = `${api.apiUrl}/v2/history/consent`;
  const preflight = await fetch(endpoint, {
    method: "OPTIONS",
    headers: { origin: api.serviceUrl },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe(
    api.serviceUrl,
  );
  expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();
  expect(
    (
      await fetch(endpoint, {
        headers: {
          origin: "https://other.invalid",
          authorization: `Bearer ${api.token(account)}`,
        },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await fetch(endpoint, {
        headers: {
          origin: api.serviceUrl,
          cookie: "session=not-api-authority",
        },
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await fetch(endpoint, {
        headers: { authorization: `Bearer ${api.guestToken(newGuest())}` },
      })
    ).status,
  ).toBe(403);
  const permitted = await fetch(endpoint, {
    headers: {
      origin: api.serviceUrl,
      authorization: `Bearer ${api.token(account)}`,
    },
  });
  expect(permitted.status).toBe(200);
  expect(permitted.headers.get("access-control-allow-origin")).toBe(
    api.serviceUrl,
  );
  expect(await permitted.json()).toEqual({ data: { enabled: false } });
  expect(
    (await request("history")).headers.get("access-control-allow-origin"),
  ).toBeNull();
});

test("Free keeps only the last five Checks; deadlines stay fixed through upgrades and Re-checks", async () => {
  const { api, request, history, create, paid } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) {
    ids.push(await create());
    await api.advance(1000);
  }
  const entries = (await history()).entries;
  expect(entries.map((e: { id: string }) => e.id)).toEqual(
    ids.slice(1).reverse(),
  );
  expect((await request(`checks/${ids[0]}`)).status).toBe(410);
  const deadline = entries[0]!.expiresAt;
  paid();
  await history();
  const current = await checkData(await request(`checks/${ids[5]}`));
  const recheck = await request(
    `checks/${ids[5]}/references/1/recheck`,
    "POST",
    { expectedRevision: current.references[0]!.revision },
  );
  expect(recheck.status).toBe(200);
  await api.advance(29 * DAY);
  expect((await request(`checks/${ids[5]}`)).status).toBe(200);
  expect((await history()).entries[0]!.expiresAt).toBe(deadline);
  await api.advance(DAY);
  expect((await request(`checks/${ids[5]}`)).status).toBe(410);
  expect((await history()).entries).toEqual([]);
});

test("paid History survives daily key deletion; downgrade locks excess and old entries without changing their deadlines", async () => {
  const { api, request, history, create, paid } = await historyApi();
  paid();
  await request("history", "PUT", { enabled: true });
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) {
    ids.push(await create());
    await api.advance(1000);
  }
  const original = (await history()).entries;
  api.state.quota.features = ["check"];
  api.state.quota.history.extendedUntil = null;
  const downgraded = (await history()).entries;
  expect(downgraded.filter((e: { locked: boolean }) => !e.locked)).toHaveLength(
    5,
  );
  expect(downgraded.find((e: { id: string }) => e.id === ids[0])?.locked).toBe(
    true,
  );
  expect((await request(`checks/${ids[0]}`)).status).toBe(403);
  expect((await request(`checks/${ids[0]}/events`)).status).toBe(403);
  expect((await request(`history/${ids[0]}/restart`, "POST")).status).toBe(403);
  await api.advance(30 * DAY);
  expect(
    (await history()).entries.every((e: { locked: boolean }) => e.locked),
  ).toBe(true);
  paid();
  const upgraded = (await history()).entries;
  expect(upgraded.map((e: { expiresAt: string }) => e.expiresAt)).toEqual(
    original.map((e: { expiresAt: string }) => e.expiresAt),
  );
  expect(upgraded.every((e: { locked: boolean }) => !e.locked)).toBe(true);
  expect((await request(`checks/${ids[0]}`)).status).toBe(200);
  await api.advance(60 * DAY);
  expect((await request(`checks/${ids[0]}`)).status).toBe(410);
  expect((await history()).entries).toEqual([]);
});

test("restart copies current fields and provenance to new billable slots, without results or manual judgments", async () => {
  const { api, request, history, create } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const id = await create("Immutable History original");
  let old = await checkData(await request(`checks/${id}`));
  const judgment = await request(
    `checks/${id}/references/1/manual-override`,
    "POST",
    {
      expectedRevision: 1,
      resultId: old.references[0]!.results[0]!.id,
      expectedOverrideId: null,
      verdict: "correct",
    },
  );
  expect(judgment.status).toBe(200);
  const edited = await request(`checks/${id}/references/1/revisions`, "POST", {
    expectedRevision: 1,
    fields: { ...old.references[0]!.fields, title: "User's current title" },
    recheck: false,
  });
  expect(edited.status).toBe(200);
  old = await checkData(edited);
  expect(old.references[0]!.results[0]!.manualOverride).not.toBeNull();
  const restarted = await request(`history/${id}/restart`, "POST");
  expect(restarted.status).toBe(201);
  const next = await checkData(restarted);
  expect(next.id).not.toBe(id);
  expect(next.references[0]!).toMatchObject({
    originalText: "Immutable History original",
    fields: { title: "User's current title" },
    quotaEffect: "new-work",
    results: [],
    manualOverride: null,
  });
  expect(next.references[0]!.revisions[0]!.reference).toEqual(
    old.references[0]!.revisions.at(-1)?.reference,
  );
  expect(
    api.state.quotaCalls.filter(
      (c) => c.path.endsWith("/reserve") && c.body.checkId === next.id,
    ),
  ).toHaveLength(1);
  expect(await checkData(await request(`checks/${id}`))).toEqual(old);
  expect(
    (await history()).entries.some((e: { id: string }) => e.id === id),
  ).toBe(true);
});

test("revoking History purges every retained Check, including locked entries and their replay", async () => {
  const { api, request, history, create, paid } = await historyApi();
  paid();
  await request("history", "PUT", { enabled: true });
  const first = await create();
  await api.advance(31 * DAY);
  api.state.quota.features = ["check"];
  api.state.quota.history.extendedUntil = null;
  expect((await history()).entries[0]!.locked).toBe(true);
  const second = await create();
  const revoked = await request("history", "PUT", { enabled: false });
  expect(revoked.status).toBe(200);
  expect(await historyData(revoked)).toEqual({ enabled: false, entries: [] });
  for (const id of [first, second]) {
    expect((await request(`checks/${id}`)).status).toBe(410);
    expect((await request(`checks/${id}/events`)).status).toBe(410);
  }
  await request("history", "PUT", { enabled: true });
  await create();
});

test("downgrade locks a Free-stored entry displaced during a paid period rather than deleting it early", async () => {
  const { api, request, history, create, paid } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const freeId = await create();
  await api.advance(1000);
  paid();
  for (let i = 0; i < 5; i++) {
    await create();
    await api.advance(1000);
  }
  api.state.quota.features = ["check"];
  api.state.quota.history.extendedUntil = null;
  const entries = (await history()).entries;
  expect(entries).toHaveLength(6);
  expect(entries.find((e: { id: string }) => e.id === freeId)).toMatchObject({
    locked: true,
  });
  paid();
  await history();
  expect((await request(`checks/${freeId}`)).status).toBe(200);
});

test("opening a stored Check and Re-checking a billed slot is free at zero Quota, while restarting is refused", async () => {
  const { api, request, create } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const id = await create();
  api.state.quota.remaining = 0;
  expect((await request(`checks/${id}`)).status).toBe(200);
  const count = api.state.quotaCalls.filter((c) =>
    c.path.endsWith("/reserve"),
  ).length;
  const recheck = await request(`checks/${id}/references/1/recheck`, "POST", {
    expectedRevision: 1,
  });
  expect(recheck.status).toBe(200);
  expect(
    api.state.quotaCalls.filter((c) => c.path.endsWith("/reserve")),
  ).toHaveLength(count);
  const denied = await request(`history/${id}/restart`, "POST");
  expect(denied.status).toBe(402);
  expect(await denied.json()).toMatchObject({
    code: "quota-insufficient",
    required: 1,
    available: 0,
  });
});

test("without consent the fixed 24-hour deadline remains; enabling History never adopts an earlier ended Check", async () => {
  const { api, request, history, create } = await historyApi();
  const id = await create();
  await request("history", "PUT", { enabled: true });
  expect((await history()).entries).toEqual([]);
  await api.advance(23 * 60 * 60 * 1000);
  expect((await request(`checks/${id}`)).status).toBe(200);
  await api.advance(60 * 60 * 1000);
  expect((await request(`checks/${id}`)).status).toBe(410);
});

test("Account deletion purges retained History and content; no other Owner can open, restart or delete it", async () => {
  const { api, account, request, create } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const id = await create();
  const other = newAccount();
  for (const [path, method] of [
    [`checks/${id}`, "GET"],
    [`history/${id}/restart`, "POST"],
    [`history/${id}`, "DELETE"],
  ])
    expect((await request(path!, method, undefined, other)).status).toBe(404);
  expect((await api.deleteOwner(account.ownerId)).status).toBe(200);
  expect((await request("history")).status).toBe(403);
  expect((await request(`checks/${id}`)).status).toBe(403);
});

test("paid feature text alone cannot extend retention without the service's bounded grant", async () => {
  const { api, request, history, create } = await historyApi();
  api.state.quota.features = ["check", "extended-history"];
  await request("history", "PUT", { enabled: true });
  await create();
  const entry = (await history()).entries[0]!;
  expect(Date.parse(entry.expiresAt) - Date.parse(entry.storedAt)).toBe(
    30 * DAY,
  );
});

test("an operator backup restores consented History without transient keys, with the fixed expiry fence applied before serving", async () => {
  let api = await startAccountApi({ worker: true, maintainOnStart: true });
  const account = newAccount();
  const request = (path: string, method = "GET", body?: unknown) =>
    fetch(`${api.apiUrl}/v2/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${api.token(account)}`,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    await request("history", "PUT", { enabled: true });
    const created = await request("checks", "POST", {
      references: [
        {
          originalText: "History backup sentinel",
          fields: { DOI: "10.1038/nphys1170" },
        },
      ],
    });
    const id = (await checkData(created)).id;
    await expect
      .poll(
        async () =>
          (await historyData(await request("history"))).entries.length,
        { timeout: 15000 },
      )
      .toBe(1);
    const dump = await backup(api.adminUrl, api.appUrl, {
      unloggedData: false,
    });
    try {
      expect((await dump.text()).includes("History backup sentinel")).toBe(
        false,
      );
      await api.stop();
      api = await startAccountApi({
        database: await dump.restore(),
        maintainOnStart: true,
      });
      const restored = await request(`checks/${id}`);
      expect(restored.status).toBe(200);
      expect(await restored.text()).toContain("History backup sentinel");
      await api.advance(30 * DAY);
      await api.restartWeb();
      expect((await request(`checks/${id}`)).status).toBe(410);
      expect((await historyData(await request("history"))).entries).toEqual([]);
    } finally {
      await dump.discard();
    }
  } finally {
    await api.stop();
  }
}, 120000);

test("a History list held at the service edge cannot publish content after consent is revoked", async () => {
  let snapshots = 0,
    holdAt = Infinity;
  let arrived!: () => void, release!: () => void;
  const arrival = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const { request, create } = await historyApi({
    service: async (req) => {
      if (req.url === "/internal/quota/snapshot" && ++snapshots === holdAt) {
        arrived();
        await held;
      }
      return undefined;
    },
  });
  await request("history", "PUT", { enabled: true });
  await create("Must not escape after revocation");
  holdAt = snapshots + 2; // authorization snapshot, then response-envelope snapshot
  const pending = request("history");
  try {
    await arrival;
    expect((await request("history", "PUT", { enabled: false })).status).toBe(
      200,
    );
  } finally {
    release();
  }
  const response = await pending;
  expect(response.status).toBe(200);
  expect(await historyData(response)).toEqual({ enabled: false, entries: [] });
});

test("restart omits removed slots, offers first-N new work and refuses an empty bibliography", async () => {
  const { api, request } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const created = await request("checks", "POST", {
    references: ["First", "Removed", "Third"].map((originalText) => ({
      originalText,
      fields: { DOI: "10.1038/nphys1170" },
    })),
  });
  const id = (await checkData(created)).id;
  let old = await checkData(await request(`checks/${id}`));
  await expect
    .poll(
      async () => {
        old = await checkData(await request(`checks/${id}`));
        return old.state;
      },
      { timeout: 15000 },
    )
    .toBe("ended");
  expect(
    (
      await request(`checks/${id}/references`, "POST", {
        expectedEventSeq: old.lastEventSeq,
        add: [],
        remove: [2],
      })
    ).status,
  ).toBe(200);
  api.state.quota.remaining = 1;
  expect((await request(`history/${id}/restart`, "POST")).status).toBe(402);
  const partial = await request(
    `history/${id}/restart?maxReferences=1`,
    "POST",
  );
  expect(partial.status).toBe(201);
  const next = await checkData(partial);
  expect(
    next.references.map((r: { originalText: string }) => r.originalText),
  ).toEqual(["First", "Third"]);
  expect(next.references[1]!.outcome).toEqual({
    kind: "status",
    status: "not-checked",
  });
  expect(
    api.state.quotaCalls.find(
      (c) => c.path.endsWith("/reserve") && c.body.checkId === next.id,
    )?.body.slots,
  ).toEqual([{ position: 1, generation: 0 }]);
  old = await checkData(await request(`checks/${id}`));
  expect(
    (
      await request(`checks/${id}/references`, "POST", {
        expectedEventSeq: old.lastEventSeq,
        add: [],
        remove: [1, 3],
      })
    ).status,
  ).toBe(200);
  expect((await request(`history/${id}/restart`, "POST")).status).toBe(400);
});

test("a delayed paid-grant snapshot cannot undo a newer downgrade", async () => {
  let capture = false;
  let arrived!: () => void, release!: () => void;
  const arrival = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const { api, request, create, paid, history } = await historyApi({
    service: async (req) => {
      if (req.url === "/internal/quota/snapshot" && capture) {
        capture = false;
        arrived();
        await held;
        return { status: 200, body: { outcome: "granted", quota: oldQuota } };
      }
      return undefined;
    },
  });
  paid();
  await request("history", "PUT", { enabled: true });
  await create();
  await api.advance(31 * DAY);
  const oldQuota = structuredClone(api.state.quota);
  capture = true;
  const pending = request("history");
  try {
    await arrival;
    api.state.quota.features = ["check"];
    api.state.quota.history.extendedUntil = null;
    api.state.quota.history.authorityVersion = 2;
    expect((await history()).entries[0]!.locked).toBe(true);
  } finally {
    release();
  }
  expect((await historyData(await pending)).entries[0]!.locked).toBe(true);
});

test("entry deletion and consent revocation do not depend on Quota availability", async () => {
  let unavailable = false;
  const { request, create } = await historyApi({
    service: (req) =>
      unavailable && req.url === "/internal/quota/snapshot"
        ? { status: 503 }
        : undefined,
  });
  await request("history", "PUT", { enabled: true });
  const first = await create();
  unavailable = true;
  expect((await request(`history/${first}`, "DELETE")).status).toBe(200);
  unavailable = false;
  expect((await request(`checks/${first}`)).status).toBe(410);
  const second = await create();
  unavailable = true;
  expect((await request("history", "PUT", { enabled: false })).status).toBe(
    200,
  );
  unavailable = false;
  expect((await request(`checks/${second}`)).status).toBe(410);
});

test("Free keeps the last five stored Checks in storage order when the injected clock does not advance", async () => {
  const { request, history, create } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await create());
  expect((await history()).entries.map((entry) => entry.id)).toEqual(
    ids.slice(1).reverse(),
  );
  expect((await request(`checks/${ids[0]}`)).status).toBe(410);
});

test("a signed downgrade fence locks History publication even while an earlier Quota reply is in flight", async () => {
  let snapshots = 0,
    holdAt = Infinity;
  let arrived!: () => void, release!: () => void;
  const arrival = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const { api, account, request, create, paid } = await historyApi({
    service: async (req) => {
      if (req.url === "/internal/quota/snapshot" && ++snapshots === holdAt) {
        arrived();
        await held;
        return { status: 200, body: { outcome: "granted", quota: oldQuota } };
      }
      return undefined;
    },
  });
  paid();
  await request("history", "PUT", { enabled: true });
  await create();
  await api.advance(31 * DAY);
  const oldQuota = structuredClone(api.state.quota);
  holdAt = snapshots + 2;
  const pending = request("history");
  try {
    await arrival;
    api.state.quota.features = ["check"];
    api.state.quota.history.extendedUntil = null;
    api.state.quota.history.authorityVersion = 2;
    expect((await api.invalidateOwner(account, 2)).status).toBe(200);
  } finally {
    release();
  }
  const entry = (await historyData(await pending)).entries[0]!;
  expect(entry.locked).toBe(true);
  expect(entry.label).toBeUndefined();
});

test("PDF reports respect History downgrade locks, entry deletion and revocation", async () => {
  const { api, request, create, paid } = await historyApi();
  paid();
  api.state.quota.features.push("verification-report");
  await request("history", "PUT", { enabled: true });
  const id = await create();
  await api.advance(31 * DAY);
  const reportPath = `checks/${id}/reports`;
  const created = await request(reportPath, "POST", {
    language: "en",
    style: "apa",
  });
  expect(created.status).toBe(202);
  const job = ReportResponse.parse(await created.json()).data;
  const path = `${reportPath}/${job.id}`;
  await expect
    .poll(
      async () =>
        ReportResponse.parse(await (await request(path)).json()).data.state,
      {
        timeout: 15000,
      },
    )
    .toBe("ready");
  expect((await request(`${path}/file`)).status).toBe(200);
  api.state.quota.history.extendedUntil = null;
  api.state.quota.history.authorityVersion++;
  for (const suffix of ["", "/file"])
    expect((await request(`${path}${suffix}`)).status).toBe(403);
  expect(
    (await request(reportPath, "POST", { language: "en", style: "apa" }))
      .status,
  ).toBe(403);
  paid();
  api.state.quota.features.push("verification-report");
  expect((await request(`${path}/file`)).status).toBe(200);
  expect((await request(`history/${id}`, "DELETE")).status).toBe(200);
  expect((await request(`${path}/file`)).status).toBe(410);
  const second = await create();
  const next = await request(`checks/${second}/reports`, "POST", {
    language: "en",
    style: "apa",
  });
  expect(next.status).toBe(202);
  const nextJob = ReportResponse.parse(await next.json()).data;
  expect((await request("history", "PUT", { enabled: false })).status).toBe(
    200,
  );
  expect(
    (await request(`checks/${second}/reports/${nextJob.id}/file`)).status,
  ).toBe(410);
});

test("disabling History waits for a worker holding the Check lock instead of deadlocking with it", async () => {
  const { api, request, create, history } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const id = await create();
  const worker = await api.database();
  try {
    // Lock order of the report and reference workers: the Check row first,
    // then its children.
    await worker.query("BEGIN");
    await worker.query(
      "SELECT id FROM verification.checks WHERE id=$1::uuid FOR UPDATE",
      [id],
    );
    const disabled = request("history", "PUT", { enabled: false });
    await expect
      .poll(
        async () =>
          (
            await worker.query<{ waiting: number }>(
              `SELECT count(*)::int AS waiting FROM pg_stat_activity
               WHERE datname=current_database() AND pid<>pg_backend_pid()
                 AND wait_event_type='Lock'`,
            )
          ).rows[0]!.waiting,
        { timeout: 10000 },
      )
      .toBeGreaterThan(0);
    await worker.query(
      "UPDATE verification.reference_slots SET position=position WHERE check_id=$1::uuid",
      [id],
    );
    await worker.query("COMMIT");
    expect((await disabled).status).toBe(200);
  } finally {
    await worker.end();
  }
  expect((await history()).entries).toEqual([]);
  expect((await request(`checks/${id}`)).status).toBe(410);
});

test("storing a sixth Free Check waits for a worker holding the displaced Check's lock instead of deadlocking with it", async () => {
  const { api, request, create, history } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) ids.push(await create());
  const displaced = ids[0]!;
  const outcome = async (id: string) => {
    const { references } = await checkData(await request(`checks/${id}`));
    const result = references[0]!.outcome;
    return result.kind === "status" ? result.status : result.kind;
  };
  const expected = await outcome(ids[4]!);
  expect(expected).not.toBe("failed");
  const worker = await api.database();
  let sixth: string;
  try {
    // Lock order of the report and reference workers: the Check row first,
    // then its children.
    await worker.query("BEGIN");
    const holder = (
      await worker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
    ).rows[0]!.pid;
    await worker.query(
      "SELECT id FROM verification.checks WHERE id=$1::uuid FOR UPDATE",
      [displaced],
    );
    const created = await request("checks", "POST", {
      references: [
        {
          originalText: "History original",
          fields: { DOI: "10.1038/nphys1170" },
        },
      ],
    });
    expect(created.status).toBe(201);
    sixth = (await checkData(created)).id;
    // Only the end of the sixth Check evicts the displaced entry, so a
    // backend blocked by this holder is that end transaction.
    await expect
      .poll(
        async () =>
          (
            await worker.query<{ waiting: number }>(
              `SELECT count(*)::int AS waiting FROM pg_stat_activity
               WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))`,
              [holder],
            )
          ).rows[0]!.waiting,
        { timeout: 10000 },
      )
      .toBeGreaterThan(0);
    await worker.query(
      "UPDATE verification.reference_slots SET position=position WHERE check_id=$1::uuid",
      [displaced],
    );
    await worker.query("COMMIT");
  } finally {
    await worker.end();
  }
  await expect
    .poll(
      async () => (await checkData(await request(`checks/${sixth}`))).state,
      { timeout: 15000 },
    )
    .toBe("ended");
  // A lost deadlock would fail the Reference instead of storing its result.
  expect(await outcome(sixth)).toBe(expected);
  expect((await history()).entries.map((entry) => entry.id)).toEqual(
    [...ids.slice(1), sixth].reverse(),
  );
  expect((await request(`checks/${displaced}`)).status).toBe(410);
});

test("an unguarded end of a Check that evicts one History entry and locks another does not deadlock with History disable", async () => {
  // No worker: only the lifecycle maintenance ends a Check here, when its
  // lease runs out. That end runs outside the Owner guard, so it can meet
  // History disable, which is guarded.
  const { api, account, request, history, paid } = await historyApi({
    worker: false,
  });
  await request("history", "PUT", { enabled: true });
  const store = async () => {
    const created = await request("checks", "POST", {
      references: [
        {
          originalText: "History original",
          fields: { DOI: "10.1038/nphys1170" },
        },
      ],
    });
    expect(created.status).toBe(201);
    const id = (await checkData(created)).id;
    await api.advance(2 * 60_000);
    expect((await checkData(await request(`checks/${id}`))).state).toBe(
      "ended",
    );
    return id;
  };
  // The oldest entry X gets locked and the next one B gets evicted. History
  // disable takes the entries in ascending id order, so X must sort before B.
  let x = await store(),
    b = await store();
  while (b < x) {
    expect((await request(`history/${x}`, "DELETE")).status).toBe(200);
    [x, b] = [b, await store()];
  }
  const free = [x, b, await store(), await store(), await store()];
  paid();
  const stored = [...free, await store()];
  expect(
    (await history()).entries.map((entry) => [entry.id, entry.locked]),
  ).toEqual(stored.map((id) => [id, false]).reverse());
  const ending = await request("checks", "POST", {
    references: [
      {
        originalText: "History original",
        fields: { DOI: "10.1038/nphys1170" },
      },
    ],
  });
  expect(ending.status).toBe(201);
  const a = (await checkData(ending)).id;
  // The signed fence ends the paid Plan without running the History rules.
  // So when A ends, it stores a Free entry: it evicts B, the oldest Free entry
  // among the last six, and must change X's flag, because five newer entries
  // stay usable.
  expect((await api.invalidateOwner(account, 2)).status).toBe(200);
  const worker = await api.database();
  let ended: Promise<void>, disabled: Promise<Response>;
  try {
    // Lock order of the report and reference workers: the Check row first,
    // then its children.
    await worker.query("BEGIN");
    const holder = (
      await worker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
    ).rows[0]!.pid;
    await worker.query(
      "SELECT id FROM verification.checks WHERE id=$1::uuid FOR UPDATE",
      [b],
    );
    const blockedBy = async (pids: number[]) =>
      (
        await worker.query<{ pid: number }>(
          // pg_stat_activity is a per-transaction snapshot; pg_locks is live.
          `SELECT DISTINCT pid FROM pg_locks
           WHERE NOT granted AND pg_blocking_pids(pid) && $1::int[]`,
          [pids],
        )
      ).rows.map((row) => row.pid);
    // A's lease runs out. Its end holds A and waits for B first.
    ended = api.advance(2 * 60_000);
    await expect.poll(() => blockedBy([holder])).toHaveLength(1);
    const [end] = await blockedBy([holder]);
    // Disable queues behind A's end: for the History consent once the end
    // reads it under a lock (#353), and before that for B after it took X.
    disabled = request("history", "PUT", { enabled: false });
    let settled = false;
    void disabled.finally(() => {
      settled = true;
    });
    // Disable reaches its row locks only after the authority round trip.
    await expect
      .poll(
        async () =>
          settled ||
          (await blockedBy([holder, end!])).filter((pid) => pid !== end)
            .length === 1,
        { timeout: 10_000 },
      )
      .toBe(true);
    await worker.query("COMMIT");
  } finally {
    await worker.end();
  }
  // A lost deadlock fails either the maintenance or History disable.
  await expect(ended).resolves.toBeUndefined();
  expect((await disabled).status).toBe(200);
  // A's end stored A before disable committed, so disable removes A too
  // (#353).
  for (const id of [...stored, a])
    expect((await request(`checks/${id}`)).status).toBe(410);
  expect(await history()).toEqual({ enabled: false, entries: [] });
});

test("a Check that ends while History disable runs does not become a History entry", async () => {
  // As above, only the unguarded lifecycle maintenance ends the Check.
  const { api, request, history } = await historyApi({ worker: false });
  await request("history", "PUT", { enabled: true });
  const store = async () => {
    const created = await request("checks", "POST", {
      references: [
        {
          originalText: "History original",
          fields: { DOI: "10.1038/nphys1170" },
        },
      ],
    });
    expect(created.status).toBe(201);
    const id = (await checkData(created)).id;
    await api.advance(2 * 60_000);
    expect((await checkData(await request(`checks/${id}`))).state).toBe(
      "ended",
    );
    return id;
  };
  // Fewer than five Free entries, so storing A changes no other entry.
  const stored = [await store(), await store()];
  const ending = await request("checks", "POST", {
    references: [
      {
        originalText: "History original",
        fields: { DOI: "10.1038/nphys1170" },
      },
    ],
  });
  expect(ending.status).toBe(201);
  const a = (await checkData(ending)).id;
  const first = await api.database();
  const second = await api.database();
  let ended: Promise<void>, disabled: Promise<Response>;
  try {
    const pid = async (connection: typeof first) =>
      (
        await connection.query<{ pid: number }>(
          "SELECT pg_backend_pid() AS pid",
        )
      ).rows[0]!.pid;
    const blockedBy = async (pids: number[]) =>
      (
        await first.query<{ pid: number }>(
          // pg_stat_activity is a per-transaction snapshot; pg_locks is live.
          `SELECT DISTINCT pid FROM pg_locks
           WHERE NOT granted AND pg_blocking_pids(pid) && $1::int[]`,
          [pids],
        )
      ).rows.map((row) => row.pid);
    const holdA = await pid(first);
    const holdX = await pid(second);
    // A worker holds A, so the maintenance's end of A waits before it runs.
    await first.query("BEGIN");
    await first.query(
      "SELECT id FROM verification.checks WHERE id=$1::uuid FOR UPDATE",
      [a],
    );
    ended = api.advance(2 * 60_000);
    let maintained = false;
    void ended.finally(() => {
      maintained = true;
    });
    await expect.poll(() => blockedBy([holdA])).toHaveLength(1);
    const [end] = await blockedBy([holdA]);
    // Another worker holds the entry disable locks first, so disable waits
    // there after it wrote the consent.
    await second.query("BEGIN");
    await second.query(
      "SELECT id FROM verification.checks WHERE id=$1::uuid FOR UPDATE",
      [[...stored].sort()[0]],
    );
    disabled = request("history", "PUT", { enabled: false });
    // Disable reaches its row locks only after the authority round trip.
    await expect
      .poll(() => blockedBy([holdX]), { timeout: 10_000 })
      .toHaveLength(1);
    const [disable] = await blockedBy([holdX]);
    // A's end now runs while disable's consent write is uncommitted.
    await first.query("COMMIT");
    await expect
      .poll(
        async () => maintained || (await blockedBy([disable!])).includes(end!),
        { timeout: 10_000 },
      )
      .toBe(true);
    await second.query("COMMIT");
  } finally {
    await first.end();
    await second.end();
  }
  await expect(ended).resolves.toBeUndefined();
  expect((await disabled).status).toBe(200);
  for (const id of stored)
    expect((await request(`checks/${id}`)).status).toBe(410);
  // A was never stored, so it keeps the retention of any ended Check, but it
  // is no History entry.
  expect(await history()).toEqual({ enabled: false, entries: [] });
});

test("a signed downgrade during report authorization refuses creation for locked History", async () => {
  let snapshots = 0,
    holdAt = Infinity;
  let arrived!: () => void, release!: () => void;
  const arrival = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const { api, account, request, create, paid } = await historyApi({
    service: async (req) => {
      if (req.url === "/internal/quota/snapshot" && ++snapshots === holdAt) {
        arrived();
        await held;
        return { status: 200, body: { outcome: "granted", quota: oldQuota } };
      }
      return undefined;
    },
  });
  paid();
  api.state.quota.features.push("verification-report");
  await request("history", "PUT", { enabled: true });
  const id = await create();
  await api.advance(31 * DAY);
  const oldQuota = structuredClone(api.state.quota);
  holdAt = snapshots + 2;
  const pending = request(`checks/${id}/reports`, "POST", {
    language: "en",
    style: "apa",
  });
  try {
    await arrival;
    api.state.quota.history.extendedUntil = null;
    api.state.quota.history.authorityVersion = 2;
    expect((await api.invalidateOwner(account, 2)).status).toBe(200);
  } finally {
    release();
  }
  expect((await pending).status).toBe(403);
});

test("worker History entitlement refresh sends only Owner and actor IDs to the private service", async () => {
  const { api, request, create } = await historyApi();
  await request("history", "PUT", { enabled: true });
  await create(
    "Private verification content must stay in the verification program",
  );
  const snapshots = api.state.quotaCalls.filter(
    (call) => call.path === "/internal/quota/snapshot",
  );
  expect(snapshots.length).toBeGreaterThan(0);
  for (const call of snapshots)
    expect(Object.keys(call.body).sort()).toEqual(["actorId", "ownerId"]);
});

test("Operator Initial values govern new History while existing deadlines stay immutable", async () => {
  const { api, request, history, create, paid } = await historyApi();
  await request("history", "PUT", { enabled: true });
  const old = await create("Old terms");
  const original = (await history()).entries[0]!.expiresAt;
  Object.assign(api.state.quota.history, {
    settingsVersion: 1,
    freeHistoryChecks: 2,
    freeHistoryDays: 12,
    paidHistoryDays: 61,
  });
  await api.advance(1000);
  const next = await create("New terms");
  const entries = (await history()).entries;
  expect(entries.find((e) => e.id === next)!.expiresAt).toBe(
    new Date(api.now() + 12 * DAY).toISOString(),
  );
  expect(entries.find((e) => e.id === old)!.expiresAt).toBe(original);
  await api.advance(1000);
  await create("Third");
  expect((await history()).entries).toHaveLength(2);
  paid();
  await api.advance(1000);
  const extended = await create("Paid new terms");
  expect(
    (await history()).entries.find((e) => e.id === extended)!.expiresAt,
  ).toBe(new Date(api.now() + 61 * DAY).toISOString());
});
