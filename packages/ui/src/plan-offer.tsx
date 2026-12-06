// SPDX-License-Identifier: AGPL-3.0-or-later
import { m } from "@source-taster/i18n";
import { Lock } from "./workspace-icons.tsx";

// #431: the host's upgradeUrl is the one switch for Plan offers. With it, the
// copy may offer a Plan or a check pack; without it (a host that sells no
// Plans), the copy states the fact and offers nothing.

/** The 80 % or 100 % Quota warning, with the offer only where Plans are sold. */
export function quotaWarningText(
  warning: "eighty" | "exhausted",
  upgradeUrl?: string,
): string {
  if (warning === "exhausted")
    return upgradeUrl
      ? m.quota_warning_exhausted()
      : m.quota_warning_exhausted_fact();
  return upgradeUrl ? m.quota_warning_eighty() : m.quota_warning_eighty_fact();
}

/** The sentence that describes a start the Quota does not cover. */
export function quotaChoiceText(
  required: number,
  available: number,
  upgradeUrl?: string,
): string {
  const values = { required: String(required), available: String(available) };
  if (available > 0)
    return upgradeUrl
      ? m.quota_choice_body(values)
      : m.quota_choice_body_fact(values);
  return upgradeUrl
    ? m.quota_choice_none(values)
    : m.quota_choice_none_fact(values);
}

const factOnly = {
  problem_quota_insufficient: "problem_quota_insufficient_fact",
  problem_history_locked: "problem_history_locked_fact",
} as const satisfies Partial<Record<keyof typeof m, keyof typeof m>>;

/** A server problem's message key, swapped for its fact-only sibling where no Plans are sold. */
export function offerProblemKey<Key extends keyof typeof m>(
  key: Key,
  upgradeUrl?: string,
): Key | (typeof factOnly)[keyof typeof factOnly] {
  return !upgradeUrl && Object.hasOwn(factOnly, key)
    ? factOnly[key as keyof typeof factOnly]
    : key;
}

/** A History entry locked under the Free rules; Delete is its only action. */
export function HistoryLockedNote({ upgradeUrl }: { upgradeUrl?: string }) {
  return (
    <p className="history-note">
      <Lock aria-hidden="true" size={16} />
      <span>
        {upgradeUrl ? (
          <>
            {m.problem_history_locked()}{" "}
            <a className="history-link" href={upgradeUrl}>
              {m.quota_upgrade()}
            </a>
          </>
        ) : (
          m.problem_history_locked_fact()
        )}
      </span>
    </p>
  );
}
