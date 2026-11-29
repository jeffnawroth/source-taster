// SPDX-License-Identifier: AGPL-3.0-or-later
// Seeded JSX fixture for security/semgrep/ts-security.yaml (#266); see
// ts-security.ts. Read as text by `semgrep --test`, never built or run.
declare const userInput: string;

export function Unsafe() {
  // ruleid: st-no-html-sink
  return <div dangerouslySetInnerHTML={{ __html: userInput }} />;
}

export function Safe() {
  // ok: st-no-html-sink
  return <div>{userInput}</div>;
}
