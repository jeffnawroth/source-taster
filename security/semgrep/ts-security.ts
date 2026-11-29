// SPDX-License-Identifier: AGPL-3.0-or-later
// Seeded fixture for security/semgrep/ts-security.yaml (#266). It is never
// imported or run: `semgrep --test` and the self-test step in
// scripts/security-scans.ts read it as text. The real scan excludes this
// directory, so the deliberate findings below never reach the gate.
declare const userInput: string;
declare const db: {
  $queryRawUnsafe(sql: string, ...values: unknown[]): unknown;
  $executeRawUnsafe(sql: string, ...values: unknown[]): unknown;
};
declare const element: { innerHTML: string; outerHTML: string };
declare function exec(command: string): void;
declare function spawn(
  command: string,
  args: string[],
  options?: { shell?: boolean },
): void;
declare const child_process: { exec(command: string): void };
declare const createHash: (algorithm: string) => unknown;
declare const createHmac: (algorithm: string, key: string) => unknown;
declare const process: { env: Record<string, string | number | undefined> };

// ruleid: st-no-dynamic-code
eval(userInput);
// ruleid: st-no-dynamic-code
const run = new Function(userInput);
// ok: st-no-dynamic-code
const parsed = JSON.parse(userInput);

// ruleid: st-no-html-sink
element.innerHTML = userInput;
// ruleid: st-no-html-sink
element.outerHTML = `<b>${userInput}</b>`;
// ruleid: st-no-html-sink
document.write(userInput);
// ok: st-no-html-sink
element.innerHTML = "";

// ruleid: st-no-shell-process
spawn("ls", [userInput], { shell: true });
// ruleid: st-no-shell-process
child_process.exec(userInput);
// ok: st-no-shell-process
spawn("ls", [userInput], { shell: false });
// ok: st-no-shell-process
spawn("ls", [userInput]);

// ruleid: st-prisma-unsafe-raw
db.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${userInput}`);
// ruleid: st-prisma-unsafe-raw
db.$executeRawUnsafe("DELETE FROM t WHERE a = " + userInput);
// ok: st-prisma-unsafe-raw
db.$queryRawUnsafe("SELECT * FROM t WHERE a = $1", userInput);

// ruleid: st-no-disabled-tls-verification
const insecureAgent = { rejectUnauthorized: false };
// ruleid: st-no-disabled-tls-verification
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
// ok: st-no-disabled-tls-verification
const secureAgent = { rejectUnauthorized: true };

// ruleid: st-no-broken-hash
createHash("md5");
// ruleid: st-no-broken-hash
createHmac("md5", "key");
// ok: st-no-broken-hash
createHash("sha256");

export { run, parsed, insecureAgent, secureAgent, exec };
