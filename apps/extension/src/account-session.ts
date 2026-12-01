// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  extensionSessionClient,
  GuestTokenError,
} from "@source-taster/contract-service/client";
import { ExtensionCredential } from "@source-taster/contract-service";
import type { SessionClient } from "@source-taster/ui/web-account-workspace";
import type { ExtensionLocalCapability } from "@source-taster/ui/guest-identity";

const sessionKey = "source-taster-extension-session-v1";
/** Random id of one signed-in session, kept when fresh proof replaces its
 * credential (ASVS V7.2.4) and new on every sign-in. Panels that observed the
 * lineage follow a rotation silently; a new lineage still ends their session. */
const lineageKey = "source-taster-extension-session-lineage-v1";
/** Trusted panel only. No sync/page storage, background proxy or Check content.
 * Cross-panel mutations and requests serialize on the extension-origin lock. */
export function extensionAccountSession(
  serviceUrl: string,
  local: ExtensionLocalCapability & { remove(key: string): Promise<void> },
  changes: {
    addListener(
      listener: (
        changes: Record<string, { newValue?: unknown }>,
        area: string,
      ) => void,
    ): void;
    removeListener(
      listener: (
        changes: Record<string, { newValue?: unknown }>,
        area: string,
      ) => void,
    ): void;
  },
  locks: LockManager = navigator.locks,
  options: { sensitive?: boolean } = {},
): SessionClient {
  const wire = extensionSessionClient({ baseUrl: serviceUrl });
  let observed: unknown;
  let lineage: unknown;
  let transaction: { challengeId: string; credential: string } | undefined;
  const exclusive = <T>(operation: () => Promise<T>) => {
    if (!locks) return Promise.reject(new Error("session-storage-unavailable"));
    return locks.request(sessionKey, operation);
  };
  async function read() {
    const value = (await local.get(sessionKey))[sessionKey];
    return value === undefined ? undefined : ExtensionCredential.parse(value);
  }
  const readLineage = async () => (await local.get(lineageKey))[lineageKey];
  async function authenticated<T>(call: (credential: string) => Promise<T>) {
    return exclusive(async () => {
      const credential = await read();
      if (!credential) throw new GuestTokenError(401);
      // Another panel's fresh proof rotated the same session: follow it before
      // its storage event arrives, so nothing leaves with the revoked credential.
      if (
        observed !== undefined &&
        credential !== observed &&
        (await readLineage()) === lineage
      )
        observed = credential;
      if (credential !== observed) throw new GuestTokenError(401);
      return call(credential);
    });
  }
  const { sensitive } = wire;
  /** Deletion revokes the session at the service; the local credential goes with
   * it, whichever outcome (`deleted` or durable `in-progress`) was reported. */
  const dropCredential = async () => {
    observed = undefined;
    lineage = undefined;
    await local.remove(sessionKey);
    await local.remove(lineageKey);
  };
  /** Confirming fresh proof replaces the session credential (ASVS V7.2.4). The
   * swap happens under the session lock, so every later request, in this panel
   * or another, carries the new credential and none the revoked one. */
  const freshProofConfirm: NonNullable<
    SessionClient["sensitive"]
  >["freshProofConfirm"] = (input) =>
    authenticated(async (credential) => {
      const { sessionCredential, ...proof } = await sensitive.freshProofConfirm(
        credential,
        input,
      );
      observed = sessionCredential;
      try {
        await local.set({ [sessionKey]: sessionCredential });
      } catch (error) {
        // The old credential is revoked and the new one cannot be kept: end the
        // session rather than leave a working credential outside trusted storage.
        await wire.signOut(sessionCredential, false).catch(() => undefined);
        await dropCredential().catch(() => undefined);
        throw error;
      }
      return proof;
    });
  return {
    invoices: {
      list: () => authenticated((c) => wire.invoices(c).list()),
      download: (id, format) =>
        authenticated((c) => wire.invoices(c).download(id, format)),
    },
    dpa: {
      state: (language) => authenticated((c) => wire.dpa(c).state(language)),
      challenge: (input) => authenticated((c) => wire.dpa(c).challenge(input)),
      conclude: (input) => authenticated((c) => wire.dpa(c).conclude(input)),
      operation: (id) => authenticated((c) => wire.dpa(c).operation(id)),
      download: (id) => authenticated((c) => wire.dpa(c).download(id)),
      object: (input) => authenticated((c) => wire.dpa(c).object(input)),
    },
    ...(options.sensitive
      ? {
          sensitive: {
            freshProofChallenge: (input) =>
              authenticated((c) => sensitive.freshProofChallenge(c, input)),
            freshProofConfirm,
            emailChangeChallenge: (input) =>
              authenticated((c) => sensitive.emailChangeChallenge(c, input)),
            emailChangeConfirm: (input) =>
              authenticated((c) => sensitive.emailChangeConfirm(c, input)),
            deleteAccount: (input) =>
              authenticated(async (c) => {
                const result = await sensitive.deleteAccount(c, input);
                await dropCredential();
                return result;
              }),
          },
        }
      : {}),
    subscribe: (changed) => {
      const listener = (
        values: Record<string, { newValue?: unknown }>,
        area: string,
      ) => {
        if (area !== "local") return;
        if (lineageKey in values) lineage = values[lineageKey]?.newValue;
        if (!(sessionKey in values)) return;
        const next = values[sessionKey]?.newValue;
        if (next === observed) return;
        const rotated =
          next !== undefined &&
          observed !== undefined &&
          !(lineageKey in values);
        observed = next;
        // A rotation keeps the Account and session: no workspace rebuild.
        if (!rotated) changed();
      };
      changes.addListener(listener);
      return () => changes.removeListener(listener);
    },
    session: () =>
      exclusive(async () => {
        const credential = await read();
        observed = credential;
        lineage = await readLineage();
        return credential ? wire.session(credential) : null;
      }),
    challenge: async (input) => {
      transaction = undefined;
      const issued = await wire.challenge(input);
      transaction = {
        challengeId: issued.challengeId,
        credential: issued.transactionCredential,
      };
      return issued;
    },
    confirm: (input) =>
      exclusive(async () => {
        if (!transaction || transaction.challengeId !== input.challengeId)
          throw new GuestTokenError(401);
        const confirmed = await wire.confirm({
          ...input,
          transactionCredential: transaction.credential,
        });
        transaction = undefined;
        observed = confirmed.sessionCredential;
        lineage = crypto.randomUUID();
        try {
          await local.set({
            [sessionKey]: confirmed.sessionCredential,
            [lineageKey]: lineage,
          });
        } catch (error) {
          // Confirmation without durable trusted storage is not a successful sign-in.
          // Best-effort revoke the orphan; never expose an authenticated workspace.
          await wire
            .signOut(confirmed.sessionCredential, false)
            .catch(() => undefined);
          throw error;
        }
        return confirmed.session;
      }),
    preferences: () => authenticated(wire.preferences),
    updatePreferences: (patch) =>
      authenticated((credential) => wire.updatePreferences(credential, patch)),
    token: () => authenticated(wire.token),
    activity: () => authenticated(wire.activity),
    // The credential leaves trusted storage whether or not the service confirms
    // the sign-out (ASVS V14.3.1); its failure is still reported to the caller.
    signOut: (everywhere) =>
      authenticated(async (credential) => {
        try {
          return await wire.signOut(credential, everywhere);
        } finally {
          await dropCredential();
        }
      }),
  };
}
