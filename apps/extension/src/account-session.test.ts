// SPDX-License-Identifier: AGPL-3.0-or-later
// ASVS 5.0.0 V7.2.4 (#358): confirming fresh proof re-authenticates, so the
// service replaces the extension session credential. The panel swaps it under
// the extension-origin session lock: nothing leaves with the revoked one, and a
// request or panel that races the swap keeps the new one.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GuestTokenError } from "@source-taster/contract-service/client";
import { extensionAccountSession } from "./account-session.ts";

const serviceUrl = "https://service.test.invalid";
const sessionKey = "source-taster-extension-session-v1";
const account = {
  accountId: "11111111-1111-4111-8111-111111111111",
  ownerId: "22222222-2222-4222-8222-222222222222",
  email: "reader@example.org",
};
const challengeId = "33333333-3333-4333-8333-333333333333";
const credential = (n: number) => `credential-${n}-${"c".repeat(40)}`;

type Listener = (
  changes: Record<string, { newValue?: unknown }>,
  area: string,
) => void;
/** One extension's `storage.local` and `onChanged`, shared by its panels. */
function extensionStorage() {
  const values = new Map<string, unknown>();
  const listeners = new Set<Listener>();
  const state = { failNextSet: false };
  const emit = (changes: Record<string, { newValue?: unknown }>) =>
    // Like the browser: listeners run after the write has resolved.
    setTimeout(() => {
      for (const listener of listeners) listener(changes, "local");
    }, 5);
  return {
    state,
    values,
    local: {
      get: (key: string) =>
        Promise.resolve(values.has(key) ? { [key]: values.get(key) } : {}),
      set: (next: Record<string, unknown>) => {
        if (state.failNextSet) {
          state.failNextSet = false;
          return Promise.reject(new Error("storage-full"));
        }
        for (const [key, value] of Object.entries(next)) values.set(key, value);
        emit(
          Object.fromEntries(
            Object.entries(next).map(([k, v]) => [k, { newValue: v }]),
          ),
        );
        return Promise.resolve();
      },
      remove: (key: string) => {
        values.delete(key);
        emit({ [key]: {} });
        return Promise.resolve();
      },
    },
    changes: {
      addListener: (listener: Listener) => listeners.add(listener),
      removeListener: (listener: Listener) => listeners.delete(listener),
    },
  };
}
/** The extension-origin Web Locks: one holder at a time, in request order. */
function lockManager() {
  let tail = Promise.resolve();
  return {
    request: (_name: string, run: () => Promise<unknown>) => {
      const result = tail.then(run);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  } as unknown as LockManager;
}
/** The private service at its HTTP edge: one live credential per session. */
function service() {
  const state = {
    live: credential(0),
    issued: 0,
    requests: [] as { path: string; bearer?: string; refused?: boolean }[],
    /** Held open until released, to let other calls race the confirmation. */
    gate: undefined as Promise<void> | undefined,
  };
  const reply = (status: number, data: unknown) =>
    new Response(
      JSON.stringify(
        status === 200
          ? { data, quota: { status: "not-implemented" } }
          : {
              type: "about:blank",
              title: "x",
              status,
              code: data,
              i18nKey: "x",
            },
      ),
      {
        status,
        headers: {
          "content-type":
            status === 200 ? "application/json" : "application/problem+json",
        },
      },
    );
  const fetch = async (url: URL | RequestInfo, init?: RequestInit) => {
    // The contract client always passes the URL as a string.
    const path = new URL(url as string).pathname.replace("/v1/extension", "");
    const bearer = new Headers(init?.headers)
      .get("authorization")
      ?.replace(/^Bearer /, "");
    state.requests.push({ path, bearer });
    if (path === "/sign-in/challenges")
      return reply(200, {
        challengeId,
        expiresIn: 300,
        resendAfter: 60,
        transactionCredential: "t".repeat(43),
      });
    if (path === "/sign-in/confirm") {
      state.live = credential(++state.issued);
      return reply(200, { session: account, sessionCredential: state.live });
    }
    if (bearer !== state.live) {
      state.requests.at(-1)!.refused = true;
      return reply(401, "unauthenticated");
    }
    if (path === "/session") return reply(200, account);
    if (path === "/account-tokens")
      return reply(200, {
        accessToken: `token-for-${bearer}`,
        tokenType: "Bearer",
        expiresIn: 300,
        expiresAt: new Date(Date.now() + 300000).toISOString(),
      });
    if (path === "/sign-out") {
      state.live = "";
      return reply(200, { signedOut: true });
    }
    if (path === "/account/fresh-proof/confirm") {
      const body = JSON.parse(init?.body as string) as { code: string };
      if (body.code !== "424242") return reply(400, "fresh-proof-invalid");
      await state.gate;
      state.live = credential(++state.issued);
      return reply(200, {
        action: "email-change",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        expiresIn: 300,
        sessionCredential: state.live,
      });
    }
    return reply(404, "not-found");
  };
  return { state, fetch };
}

let edge: ReturnType<typeof service>;
const realFetch = globalThis.fetch;
beforeEach(() => {
  edge = service();
  globalThis.fetch = edge.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
function panel(
  storage: ReturnType<typeof extensionStorage>,
  locks: LockManager,
) {
  const client = extensionAccountSession(
    serviceUrl,
    storage.local,
    storage.changes,
    locks,
    { sensitive: true },
  );
  let changed = 0;
  const unsubscribe = client.subscribe!(() => {
    changed += 1;
  });
  return {
    client,
    sensitive: client.sensitive!,
    changed: () => changed,
    unsubscribe,
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const confirm = { challengeId, code: "424242" };

await test("confirming fresh proof swaps the stored credential and returns no credential to the UI", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const { client, sensitive, changed, unsubscribe } = panel(
    storage,
    lockManager(),
  );
  assert.deepEqual(await client.session(), account);
  const proof = await sensitive.freshProofConfirm(confirm);
  assert.equal(proof.action, "email-change");
  assert.equal("sessionCredential" in proof, false);
  assert.equal(storage.values.get(sessionKey), credential(1));
  const mark = edge.state.requests.length;
  await client.token();
  await settle();
  assert.deepEqual(
    edge.state.requests.slice(mark).map((r) => r.bearer),
    [credential(1)],
  );
  // Same Account, same session: the workspace is not rebuilt.
  assert.equal(changed(), 0);
  unsubscribe();
});

await test("a wrong code keeps the credential", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const { client, sensitive } = panel(storage, lockManager());
  await client.session();
  await assert.rejects(
    sensitive.freshProofConfirm({ challengeId, code: "000000" }),
    (e: unknown) => e instanceof GuestTokenError && e.status === 400,
  );
  assert.equal(storage.values.get(sessionKey), credential(0));
  await client.token();
});

await test("a request issued during the confirmation waits for the swap and carries the new credential", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const { client, sensitive } = panel(storage, lockManager());
  await client.session();
  let release!: () => void;
  edge.state.gate = new Promise((resolve) => (release = resolve));
  const confirming = sensitive.freshProofConfirm(confirm);
  const token = client.token();
  await settle();
  release();
  await confirming;
  assert.equal((await token).accessToken, `token-for-${credential(1)}`);
  const confirmAt = edge.state.requests.findIndex(
    (r) => r.path === "/account/fresh-proof/confirm",
  );
  assert.deepEqual(
    edge.state.requests.slice(confirmAt + 1).map((r) => r.bearer),
    [credential(1)],
  );
});

await test("another panel adopts the rotated credential without ending its session", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const locks = lockManager();
  const a = panel(storage, locks),
    b = panel(storage, locks);
  await a.client.session();
  await b.client.session();
  await a.sensitive.freshProofConfirm(confirm);
  // Before the storage event reaches it, b already uses the new credential.
  assert.equal(
    (await b.client.token()).accessToken,
    `token-for-${credential(1)}`,
  );
  await settle();
  assert.equal(b.changed(), 0);
  // Two rotations in a row are followed too.
  await a.sensitive.freshProofConfirm(confirm);
  await settle();
  assert.equal(
    (await b.client.token()).accessToken,
    `token-for-${credential(2)}`,
  );
  assert.equal(b.changed(), 0);
  // Not one request left with a revoked credential.
  assert.equal(
    edge.state.requests.some((r) => r.refused),
    false,
  );
  a.unsubscribe();
  b.unsubscribe();
});

await test("a panel that missed several rotations still follows the session", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const locks = lockManager();
  const a = panel(storage, locks),
    b = panel(storage, locks);
  await b.client.session();
  await a.client.session();
  await a.sensitive.freshProofConfirm(confirm);
  await a.sensitive.freshProofConfirm(confirm);
  assert.equal(
    (await b.client.token()).accessToken,
    `token-for-${credential(2)}`,
  );
  await settle();
  assert.equal(
    (await b.client.token()).accessToken,
    `token-for-${credential(2)}`,
  );
  assert.equal(b.changed(), 0);
  a.unsubscribe();
  b.unsubscribe();
});

await test("another panel's sign-in to a new session still ends this panel's session", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const locks = lockManager();
  const a = panel(storage, locks),
    b = panel(storage, locks);
  await b.client.session();
  // A sign-in elsewhere replaced the credential; it is no rotation of b's.
  await a.client.challenge({ email: account.email, language: "en" });
  await a.client.confirm({ challengeId, code: "424242" });
  await assert.rejects(
    b.client.token(),
    (e: unknown) => e instanceof GuestTokenError && e.status === 401,
  );
  await settle();
  assert.equal(b.changed(), 1);
  a.unsubscribe();
  b.unsubscribe();
});

await test("a swap that cannot be stored revokes the new credential and fails", async () => {
  const storage = extensionStorage();
  storage.values.set(sessionKey, credential(0));
  const { client, sensitive } = panel(storage, lockManager());
  await client.session();
  storage.state.failNextSet = true;
  await assert.rejects(sensitive.freshProofConfirm(confirm), /storage-full/);
  assert.equal(edge.state.requests.at(-1)?.path, "/sign-out");
  assert.equal(edge.state.requests.at(-1)?.bearer, credential(1));
  assert.equal(edge.state.live, "");
  await assert.rejects(
    client.token(),
    (e: unknown) => e instanceof GuestTokenError && e.status === 401,
  );
});
