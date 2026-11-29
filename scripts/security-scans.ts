// SPDX-License-Identifier: AGPL-3.0-or-later
// Semgrep CE, Gitleaks and ZAP Baseline gates (ADR-0015, #266). One entry point
// so CI and a developer run the very same pinned tools and the very same
// fail-closed checks:
//
//   node scripts/security-scans.ts semgrep | semgrep-selftest
//   node scripts/security-scans.ts gitleaks [--range <base>..<head>] | gitleaks-selftest
//   node scripts/security-scans.ts zap | zap-selftest
//   node scripts/security-scans.ts dispositions
//
// Fail-closed rules shared by every command: a report is only read if this run
// wrote it (stale files are deleted first), an empty or unparsable report is a
// failure, a scan that covered nothing is a failure, and a tool that does not
// report its pinned version is a failure. A finding blocks unless a current
// entry in security/dispositions.json (owner, deadline, expiry) covers it.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// ---------------------------------------------------------------- pins
// Each pin is a version plus an image digest or file checksum. A change needs a
// reviewed commit, like the OSV-Scanner pin in .github/workflows/ci.yml.
export const pins = {
  semgrep: {
    version: "1.187.0",
    image:
      "semgrep/semgrep:1.187.0@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062",
  },
  gitleaks: {
    version: "8.30.1",
    linuxAmd64Sha256:
      "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
  },
  zap: {
    version: "2.17.0",
    image:
      "zaproxy/zap-stable:2.17.0@sha256:c2d63bbb2d907a5c5257914fb20e26e969c92b25f265def7f89f08203f912882",
  },
} as const;

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = resolve(root, ".tmp", "security");
const dispositionsPath = resolve(root, "security", "dispositions.json");
const semgrepRules = "security/semgrep/ts-security.yaml";
// The scan reads the whole repository; these are the only exclusions. The
// fixture directory holds the deliberate findings of the self-test.
const semgrepExcludes = [
  "node_modules",
  "dist",
  "dist-preview",
  ".tmp",
  ".git",
  "security/semgrep",
];

class GateError extends Error {}
function fail(message: string): never {
  throw new GateError(message);
}
function log(message: string) {
  console.log(`[security] ${message}`);
}
function fresh(path: string) {
  mkdirSync(resolve(path, ".."), { recursive: true });
  rmSync(path, { force: true });
}
function readJson<T>(path: string, what: string): T {
  if (!existsSync(path)) fail(`${what} was not written by this run`);
  const text = readFileSync(path, "utf8");
  if (!text.trim()) fail(`${what} is empty`);
  try {
    return JSON.parse(text) as T;
  } catch {
    return fail(`${what} is not valid JSON`);
  }
}
function sha256(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// ---------------------------------------------------------- dispositions
export interface Disposition {
  id: string;
  tool: "semgrep" | "gitleaks" | "zap";
  /** Semgrep rule id, Gitleaks rule id or ZAP plugin id. */
  rule: string;
  /** Where the finding is, or the shape of the value the entry covers. */
  location: string;
  decision: string;
  owner: string;
  /** Date by which the owner fixes it or renews the decision. */
  deadline: string;
  /** Date after which the entry no longer excuses anything. */
  expires: string;
  issue?: string;
}
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
export function validateDispositions(
  list: Disposition[],
  now: Date,
): { problems: string[]; active: Disposition[] } {
  const problems: string[] = [];
  const active: Disposition[] = [];
  const seen = new Set<string>();
  for (const d of list) {
    const label = d.id ?? "(no id)";
    for (const field of [
      "id",
      "tool",
      "rule",
      "location",
      "decision",
      "owner",
      "deadline",
      "expires",
    ] as const)
      if (typeof d[field] !== "string" || !d[field].trim())
        problems.push(`${label}: missing ${field}`);
    if (seen.has(d.id)) problems.push(`${label}: duplicate id`);
    seen.add(d.id);
    if (!isoDate.test(d.deadline ?? "") || !isoDate.test(d.expires ?? "")) {
      problems.push(`${label}: deadline and expires must be YYYY-MM-DD`);
      continue;
    }
    if (d.deadline > d.expires)
      problems.push(`${label}: deadline is after expiry`);
    const today = now.toISOString().slice(0, 10);
    // ADR-0015: an expired disposition blocks the release.
    if (d.expires < today)
      problems.push(`${label}: expired on ${d.expires} (owner ${d.owner})`);
    else active.push(d);
  }
  return { problems, active };
}
function loadDispositions(now = new Date()) {
  const file = readJson<{ dispositions: Disposition[] }>(
    dispositionsPath,
    "security/dispositions.json",
  );
  if (!Array.isArray(file.dispositions))
    fail("dispositions.json needs a dispositions array");
  return { ...validateDispositions(file.dispositions, now), all: file };
}

function dispositionsCommand() {
  const { problems, active, all } = loadDispositions();
  if (problems.length) fail(`dispositions: ${problems.join("; ")}`);
  log(`${active.length}/${all.dispositions.length} dispositions are current`);
}

// ---------------------------------------------------------------- process
function run(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: options.env ?? process.env,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) fail(`${command} could not run: ${result.error.message}`);
  return result;
}
function docker(args: string[]) {
  return run("docker", args);
}

// ----------------------------------------------------------------- semgrep
interface SemgrepReport {
  version: string;
  results: {
    check_id: string;
    path: string;
    start: { line: number };
    extra: { severity: string };
  }[];
  errors: { level: string; type: unknown; path?: string }[];
  paths: { scanned: string[] };
}
interface SemgrepRule {
  id: string;
  severity: string;
  metadata?: { confidence?: string; asvs?: string; cwe?: string };
}
function readRules(): SemgrepRule[] {
  const rules = (
    parse(readFileSync(resolve(root, semgrepRules), "utf8")) as {
      rules: SemgrepRule[];
    }
  ).rules;
  if (!rules?.length) fail("the Semgrep ruleset is empty");
  return rules;
}
/** The reviewed-ruleset policy: only high-confidence, blocking rules. */
export function rulePolicyProblems(rules: SemgrepRule[]) {
  const problems: string[] = [];
  for (const rule of rules) {
    if (!/^st-[a-z0-9-]+$/.test(rule.id))
      problems.push(`${rule.id}: ids start with st-`);
    if (rule.severity !== "ERROR")
      problems.push(`${rule.id}: severity must be ERROR`);
    if (rule.metadata?.confidence !== "HIGH")
      problems.push(`${rule.id}: metadata.confidence must be HIGH`);
    if (!rule.metadata?.asvs || !rule.metadata?.cwe)
      problems.push(`${rule.id}: metadata needs asvs and cwe`);
  }
  return problems;
}
function semgrepDocker(args: string[]) {
  mkdirSync(outDir, { recursive: true });
  return docker([
    "run",
    "--rm",
    "--platform",
    "linux/amd64",
    "-e",
    "HOME=/tmp",
    "-e",
    "SEMGREP_SEND_METRICS=off",
    "-v",
    `${root}:/src:ro`,
    "-v",
    `${outDir}:/out`,
    "-w",
    "/src",
    pins.semgrep.image,
    "semgrep",
    ...args,
  ]);
}
const semgrepCommon = ["--metrics=off", "--disable-version-check"];
/** `nosemgrep` comments must name a rule and a current disposition. */
function inlineExceptionProblems(active: Disposition[]) {
  const files = run("git", ["ls-files", "-z"]).stdout.split("\0");
  const problems: string[] = [];
  const used = new Set<string>();
  for (const file of files) {
    if (
      !/\.(?:[cm]?[jt]sx?)$/.test(file) ||
      file.startsWith("security/semgrep/") ||
      file === "scripts/security-scans.ts"
    )
      continue;
    const path = resolve(root, file);
    if (!existsSync(path)) continue;
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (!line.includes("nosemgrep")) return;
        const m = line.match(/nosemgrep: (st-[a-z0-9-]+) -- .+\((D-\d+-\d+)\)/);
        const at = `${file}:${index + 1}`;
        if (!m) return void problems.push(`${at}: malformed nosemgrep`);
        const entry = active.find((d) => d.id === m[2]);
        if (!entry || entry.tool !== "semgrep" || entry.rule !== m[1])
          problems.push(`${at}: ${m[2]} is not a current ${m[1]} disposition`);
        else used.add(entry.id);
      });
  }
  for (const d of active)
    if (d.tool === "semgrep" && !used.has(d.id))
      problems.push(`${d.id}: no matching nosemgrep comment remains`);
  return problems;
}
function semgrep() {
  const rules = readRules();
  const policy = rulePolicyProblems(rules);
  if (policy.length) fail(`ruleset policy: ${policy.join("; ")}`);
  const { problems, active } = loadDispositions();
  if (problems.length) fail(`dispositions: ${problems.join("; ")}`);
  const inline = inlineExceptionProblems(active);
  if (inline.length) fail(`nosemgrep: ${inline.join("; ")}`);
  const report = resolve(outDir, "semgrep.json");
  fresh(report);
  const result = semgrepDocker([
    "scan",
    "--config",
    semgrepRules,
    ...semgrepCommon,
    "--no-git-ignore",
    "--severity",
    "ERROR",
    "--error",
    "--json",
    "--output",
    "/out/semgrep.json",
    ...semgrepExcludes.flatMap((p) => ["--exclude", p]),
    ".",
  ]);
  const data = readJson<SemgrepReport>(report, "Semgrep report");
  if (data.version !== pins.semgrep.version)
    fail(`Semgrep reported ${data.version}, pinned ${pins.semgrep.version}`);
  // Scope proof: a scan that read next to nothing is not a pass.
  const scanned = new Set(data.paths?.scanned ?? []);
  for (const anchor of [
    "apps/server/src/web.ts",
    "apps/web/src/main.tsx",
    "scripts/audit.ts",
  ])
    if (!scanned.has(anchor)) fail(`Semgrep did not scan ${anchor}`);
  if (scanned.size < 200) fail(`Semgrep scanned only ${scanned.size} files`);
  if (scanned.has("security/semgrep/ts-security.ts"))
    fail("the seeded fixture leaked into the real scan");
  const hard = (data.errors ?? []).filter((e) => e.level === "error");
  if (hard.length) fail(`Semgrep reported ${hard.length} scan errors`);
  if (data.results.length || result.status !== 0) {
    for (const r of data.results)
      console.error(`${r.check_id} ${r.path}:${r.start.line}`);
    fail(
      `Semgrep found ${data.results.length} blocking findings (exit ${result.status})`,
    );
  }
  writeFileSync(
    resolve(outDir, "semgrep-summary.json"),
    JSON.stringify(
      {
        tool: "semgrep",
        version: data.version,
        image: pins.semgrep.image,
        ruleset: semgrepRules,
        rulesetSha256: sha256(resolve(root, semgrepRules)),
        rules: rules.map((r) => r.id),
        scannedFiles: scanned.size,
        partialParsing: (data.errors ?? []).length,
        findings: 0,
        dispositions: active
          .filter((d) => d.tool === "semgrep")
          .map((d) => d.id),
      },
      null,
      2,
    ),
  );
  log(`Semgrep ${data.version}: ${scanned.size} files, 0 findings`);
}
function semgrepSelftest() {
  const rules = readRules();
  const report = resolve(outDir, "semgrep-selftest.json");
  fresh(report);
  // 1. Each rule's positive and negative annotations hold.
  const test = semgrepDocker(["--test", ...semgrepCommon, "security/semgrep"]);
  const text = `${test.stdout}${test.stderr}`;
  if (test.status !== 0 || !/All tests passed/.test(text))
    fail(`semgrep --test failed:\n${text}`);
  // 2. The real scan command exits non-zero on the seeded fixture, and every
  // rule of the ruleset fires there.
  const seeded = semgrepDocker([
    "scan",
    "--config",
    semgrepRules,
    ...semgrepCommon,
    "--no-git-ignore",
    "--severity",
    "ERROR",
    "--error",
    "--json",
    "--output",
    "/out/semgrep-selftest.json",
    "security/semgrep",
  ]);
  const data = readJson<SemgrepReport>(report, "Semgrep self-test report");
  if (seeded.status !== 1)
    fail(`the seeded fixture must fail the scan (exit ${seeded.status})`);
  const fired = new Set(data.results.map((r) => r.check_id.split(".").pop()));
  for (const rule of rules)
    if (!fired.has(rule.id)) fail(`seeded fixture did not trip ${rule.id}`);
  log(`Semgrep self-test: ${rules.length} rules tested, seeded scan fails`);
}

// ---------------------------------------------------------------- gitleaks
const gitleaksBin = () =>
  resolve(root, process.env.GITLEAKS_BIN ?? ".tmp/security/gitleaks");
interface GitleaksFinding {
  RuleID: string;
  File: string;
  Commit: string;
}
function gitleaksRun(
  repo: string,
  report: string,
  range: string | undefined,
  config: string,
) {
  fresh(report);
  const bin = gitleaksBin();
  if (!existsSync(bin)) fail(`Gitleaks binary missing at ${bin}`);
  const version = run(bin, ["version"]).stdout.trim();
  if (version !== pins.gitleaks.version)
    fail(`Gitleaks reported ${version}, pinned ${pins.gitleaks.version}`);
  const result = run(
    bin,
    [
      "git",
      "--no-banner",
      "--redact",
      "--config",
      config,
      "--report-format",
      "json",
      "--report-path",
      report,
      "--exit-code",
      "1",
      ...(range ? ["--log-opts", range] : []),
      repo,
    ],
    { cwd: repo },
  );
  const commits = Number(
    `${result.stdout}${result.stderr}`.match(/(\d+) commits scanned/)?.[1],
  );
  if (!Number.isInteger(commits) || commits < 1)
    fail("Gitleaks scanned no commits");
  const findings = readJson<GitleaksFinding[] | null>(
    report,
    "Gitleaks report",
  );
  if (!Array.isArray(findings)) fail("Gitleaks report is not an array");
  return { status: result.status, commits, findings, version };
}
function gitleaks(argv: string[]) {
  const rangeAt = argv.indexOf("--range");
  const range = rangeAt >= 0 ? argv[rangeAt + 1] : undefined;
  if (rangeAt >= 0 && !/^[0-9a-f]{40}\.\.[0-9a-f]{40}$/.test(range ?? ""))
    fail("--range needs <40-hex>..<40-hex>");
  if (!range) {
    // A shallow clone would scan only the tip and call that "full history".
    const shallow = run("git", ["rev-parse", "--is-shallow-repository"]);
    if (shallow.stdout.trim() !== "false")
      fail("full-history mode needs a complete clone (fetch-depth: 0)");
  }
  const { problems, active } = loadDispositions();
  if (problems.length) fail(`dispositions: ${problems.join("; ")}`);
  const report = resolve(outDir, "gitleaks.json");
  const result = gitleaksRun(
    root,
    report,
    range,
    resolve(root, ".gitleaks.toml"),
  );
  if (result.status !== 0 || result.findings.length) {
    for (const f of result.findings)
      console.error(`${f.RuleID} ${f.File} (${f.Commit.slice(0, 10)})`);
    fail(
      `Gitleaks found ${result.findings.length} leaks (exit ${result.status})`,
    );
  }
  writeFileSync(
    resolve(outDir, "gitleaks-summary.json"),
    JSON.stringify(
      {
        tool: "gitleaks",
        version: result.version,
        mode: range ? "range" : "full-history",
        range: range ?? null,
        commitsScanned: result.commits,
        findings: 0,
        redacted: true,
        configSha256: sha256(resolve(root, ".gitleaks.toml")),
        dispositions: active
          .filter((d) => d.tool === "gitleaks")
          .map((d) => d.id),
      },
      null,
      2,
    ),
  );
  log(
    `Gitleaks ${result.version}: ${result.commits} commits (${range ? "range" : "full history"}), 0 leaks`,
  );
}
function git(cwd: string, ...args: string[]) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) fail(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
function gitleaksSelftest() {
  const dir = mkdtempSync(join(tmpdir(), "gitleaks-selftest-"));
  try {
    git(dir, "init", "--quiet", "--initial-branch=main");
    git(dir, "config", "user.email", "selftest@example.invalid");
    git(dir, "config", "user.name", "selftest");
    git(dir, "config", "commit.gpgsign", "false");
    cpSync(resolve(root, ".gitleaks.toml"), join(dir, ".gitleaks.toml"));
    mkdirSync(join(dir, "docs", "evidence"), { recursive: true });
    // A checksum in the allowlisted shape and path: must stay silent.
    writeFileSync(
      join(dir, "docs", "evidence", "digest.json"),
      JSON.stringify({ apiKey: "ab".repeat(32) }),
    );
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "digest only");
    const clean = git(dir, "rev-parse", "HEAD");
    const config = join(dir, ".gitleaks.toml");
    const quiet = gitleaksRun(
      dir,
      resolve(outDir, "gitleaks-selftest-clean.json"),
      undefined,
      config,
    );
    if (quiet.status !== 0 || quiet.findings.length)
      fail("the allowlisted checksum shape must not be reported");
    // The seeded secret is built here and never written into this repository:
    // an obviously fake AWS access key id (AKIA + FAKE...TEST...) in an
    // allowlisted path, so the allowlist is proven not to hide a real key
    // shape. It needs enough entropy for the rule to fire, hence the digits.
    const seeded = `AKIA${"FAKE2Q7"}${"TEST3WXYZ"}`;
    writeFileSync(
      join(dir, "docs", "evidence", "seeded.json"),
      JSON.stringify({ awsAccessKeyId: seeded }),
    );
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "seeded fixture");
    const head = git(dir, "rev-parse", "HEAD");
    for (const [label, range] of [
      ["full history", undefined],
      ["range", `${clean}..${head}`],
    ] as const) {
      const report = resolve(outDir, "gitleaks-selftest.json");
      const result = gitleaksRun(dir, report, range, config);
      if (result.status !== 1)
        fail(
          `${label}: the seeded secret must fail the scan (exit ${result.status})`,
        );
      if (!result.findings.some((f) => f.RuleID === "aws-access-token"))
        fail(`${label}: aws-access-token did not fire`);
      if (readFileSync(report, "utf8").includes(seeded))
        fail(`${label}: the report is not redacted`);
    }
    log("Gitleaks self-test: seeded secret fails full-history and range scans");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --------------------------------------------------------------------- zap
interface ZapAlert {
  pluginid: string;
  alertRef?: string;
  alert: string;
  riskcode: string;
  confidence?: string;
  count?: string;
  instances?: { uri: string; method?: string }[];
}
interface ZapReport {
  "@version": string;
  site?: { "@name": string; alerts?: ZapAlert[] }[];
}
interface ZapCoverage {
  target: string;
  urls: string[];
  openapi: string[];
}
export interface ZapVerdict {
  failures: string[];
  rows: {
    pluginid: string;
    alert: string;
    risk: string;
    count: string;
    status: string;
  }[];
}
const zapRisk = ["Informational", "Low", "Medium", "High"];
/**
 * ZAP triage per ADR-0015 for a passive baseline: a High alert always blocks
 * (it cannot be shown unexploitable from passive evidence); Medium and Low
 * alerts block unless a current disposition names the plugin id; Informational
 * alerts are listed only. A report that saw too little blocks.
 */
export function evaluateZap(
  report: ZapReport,
  coverage: ZapCoverage,
  dispositions: Disposition[],
  expected: { version: string; minApiUrls: number },
): ZapVerdict {
  const failures: string[] = [];
  const rows: ZapVerdict["rows"] = [];
  if (report["@version"] !== expected.version)
    failures.push(
      `ZAP reported ${report["@version"]}, pinned ${expected.version}`,
    );
  const sites = report.site ?? [];
  if (!sites.length)
    failures.push("ZAP report has no site: nothing was scanned");
  const origin = new URL(coverage.target).origin;
  const urls = coverage.urls.filter((u) => u.startsWith(origin));
  const path = (u: string) => new URL(u).pathname;
  if (!urls.some((u) => path(u) === "/"))
    failures.push("the web app root was not reached");
  if (!urls.some((u) => path(u).startsWith("/assets/")))
    failures.push("no built web asset was reached");
  const api = urls.filter((u) => /^\/v\d+\//.test(path(u)));
  if (api.length < expected.minApiUrls)
    failures.push(
      `only ${api.length} API URLs were reached, ${expected.minApiUrls} expected from the OpenAPI import`,
    );
  if (coverage.openapi.length < expected.minApiUrls)
    failures.push("the OpenAPI import produced too few operations");
  for (const site of sites)
    for (const alert of site.alerts ?? []) {
      const risk = zapRisk[Number(alert.riskcode)] ?? "Unknown";
      const covering = dispositions.find(
        (d) => d.tool === "zap" && d.rule === alert.pluginid,
      );
      let status: string;
      if (risk === "Informational") status = "informational";
      else if (risk === "High") {
        status = "BLOCKS (high)";
        failures.push(`ZAP ${alert.pluginid} ${alert.alert}: High blocks`);
      } else if (risk === "Unknown") {
        status = "BLOCKS (unknown risk)";
        failures.push(`ZAP ${alert.pluginid}: unknown risk ${alert.riskcode}`);
      } else if (covering) status = `dispositioned ${covering.id}`;
      else {
        status = "BLOCKS (untriaged)";
        failures.push(
          `ZAP ${alert.pluginid} ${alert.alert}: ${risk} has no current disposition`,
        );
      }
      rows.push({
        pluginid: alert.pluginid,
        alert: alert.alert,
        risk,
        count: alert.count ?? String(alert.instances?.length ?? 0),
        status,
      });
    }
  return { failures, rows };
}
function zapTable(verdict: ZapVerdict) {
  return [
    "| Plugin | Alert | Risk | Instances | Status |",
    "| --- | --- | --- | --- | --- |",
    ...verdict.rows.map(
      (r) =>
        `| ${r.pluginid} | ${r.alert} | ${r.risk} | ${r.count} | ${r.status} |`,
    ),
  ].join("\n");
}
async function waitFor(path: string, ms: number, alive: () => boolean) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (existsSync(path) && readFileSync(path, "utf8").trim()) return;
    if (!alive()) fail("the scan target exited during startup");
    await new Promise((r) => setTimeout(r, 500));
  }
  fail("the scan target did not become ready");
}
/** Runs ZAP Baseline in its pinned image against `target`; returns raw files. */
function zapBaseline(
  work: string,
  target: string,
  specPath: string,
): { report: ZapReport; coverage: ZapCoverage } {
  const workDir = resolve(outDir, work);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  // The container's zap user must be able to write the report directory.
  chmodSync(workDir, 0o777);
  cpSync(resolve(root, "security/zap/hook.py"), join(workDir, "hook.py"));
  cpSync(specPath, join(workDir, "openapi.json"));
  const linux = process.platform === "linux";
  const url = new URL(target);
  // Docker Desktop (developer machines) has no host networking.
  if (!linux) url.hostname = "host.docker.internal";
  const result = docker([
    "run",
    "--rm",
    "--platform",
    "linux/amd64",
    ...(linux ? ["--network", "host"] : []),
    "-v",
    `${workDir}:/zap/wrk:rw`,
    "-e",
    `ZAP_TARGET=${url.origin}`,
    pins.zap.image,
    "zap-baseline.py",
    "-t",
    url.origin,
    "-J",
    "report.json",
    "-r",
    "report.html",
    "-w",
    "report.md",
    "-m",
    "2",
    // Warnings are triaged by this script; only a tool failure is non-zero.
    "-I",
    "--hook",
    "/zap/wrk/hook.py",
  ]);
  writeFileSync(
    join(workDir, "zap-stdout.log"),
    `${result.stdout}\n${result.stderr}`,
  );
  if (result.status !== 0)
    fail(`ZAP Baseline exited ${result.status}; see ${work}/zap-stdout.log`);
  const report = readJson<ZapReport>(
    join(workDir, "report.json"),
    "ZAP report",
  );
  const coverage = readJson<ZapCoverage>(
    join(workDir, "coverage.json"),
    "ZAP coverage record",
  );
  // The baseline sees the container-side hostname; normalise to the target.
  const fix = (u: string) => u.replace(url.origin, new URL(target).origin);
  return {
    report,
    coverage: {
      target: new URL(target).origin,
      urls: coverage.urls.map(fix),
      openapi: coverage.openapi,
    },
  };
}
const minApiUrls = 15;
async function zap() {
  const webIndex = resolve(root, "apps/web/dist/index.html");
  if (!existsSync(webIndex)) fail("build the web app first (apps/web/dist)");
  const { problems, active } = loadDispositions();
  if (problems.length) fail(`dispositions: ${problems.join("; ")}`);
  mkdirSync(outDir, { recursive: true });
  const ready = resolve(outDir, "zap-target-ready");
  rmSync(ready, { force: true });
  const port = process.env.ZAP_TARGET_PORT ?? "3190";
  const serverDir = resolve(root, "apps/server");
  const service = spawn(
    process.execPath,
    ["scripts/zap-serve.ts", port, ready],
    { cwd: serverDir, env: { ...process.env }, stdio: "inherit" },
  );
  let exited = false;
  service.once("exit", () => (exited = true));
  try {
    await waitFor(ready, 120_000, () => !exited);
    const target = readFileSync(ready, "utf8").trim();
    const { report, coverage } = zapBaseline(
      "zap",
      target,
      resolve(root, "packages/contract-verification/openapi-v2.json"),
    );
    const verdict = evaluateZap(report, coverage, active, {
      version: pins.zap.version,
      minApiUrls,
    });
    const table = zapTable(verdict);
    writeFileSync(resolve(outDir, "zap/triage.md"), `${table}\n`);
    writeFileSync(
      resolve(outDir, "zap/triage.json"),
      JSON.stringify(
        {
          tool: "zap-baseline",
          version: pins.zap.version,
          image: pins.zap.image,
          topology:
            "built web app and API served by one process (zap-serve.ts)",
          apiSpec: "packages/contract-verification/openapi-v2.json",
          urlsReached: coverage.urls.length,
          openapiOperations: coverage.openapi.length,
          alerts: verdict.rows,
          failures: verdict.failures,
        },
        null,
        2,
      ),
    );
    console.log(table);
    if (verdict.failures.length) fail(verdict.failures.join("\n"));
    log(
      `ZAP ${pins.zap.version}: ${coverage.urls.length} URLs, triage complete`,
    );
  } finally {
    service.kill("SIGTERM");
    await new Promise((r) => (exited ? r(null) : service.once("exit", r)));
  }
}
/**
 * Seeded fixture: a server that deliberately answers without a Content
 * Security Policy and sets a cookie without HttpOnly or SameSite. The pinned ZAP
 * must report it and the triage must block it; the same fixture with its alerts
 * dispositioned must pass, which proves a disposition is what clears a finding.
 */
async function zapSelftest() {
  const stub: ZapCoverage = {
    target: "http://127.0.0.1",
    urls: [],
    openapi: [],
  };
  // Pure triage checks first: no tool run needed, they pin the policy.
  const now = new Date("2026-11-29T00:00:00Z");
  const entry = (rule: string, expires: string): Disposition => ({
    id: "D-selftest-01",
    tool: "zap",
    rule,
    location: "self-test",
    decision: "self-test",
    owner: "selftest",
    deadline: "2026-12-01",
    expires,
  });
  const alert = (risk: string): ZapReport => ({
    "@version": pins.zap.version,
    site: [
      { "@name": "x", alerts: [{ pluginid: "1", alert: "a", riskcode: risk }] },
    ],
  });
  const covered: ZapCoverage = {
    target: "http://127.0.0.1:1",
    urls: [
      "http://127.0.0.1:1/",
      "http://127.0.0.1:1/assets/a.js",
      ...Array.from(
        { length: minApiUrls },
        (_, i) => `http://127.0.0.1:1/v1/x${i}`,
      ),
    ],
    openapi: Array.from({ length: minApiUrls }, (_, i) => `GET /v1/x${i}`),
  };
  const expected = { version: pins.zap.version, minApiUrls };
  const cases: [string, ZapVerdict, boolean][] = [
    ["high blocks", evaluateZap(alert("3"), covered, [], expected), true],
    [
      "high is not dispositionable",
      evaluateZap(alert("3"), covered, [entry("1", "2027-01-01")], expected),
      true,
    ],
    [
      "untriaged medium blocks",
      evaluateZap(alert("2"), covered, [], expected),
      true,
    ],
    [
      "triaged medium passes",
      evaluateZap(
        alert("2"),
        covered,
        validateDispositions([entry("1", "2027-01-01")], now).active,
        expected,
      ),
      false,
    ],
    [
      "expired disposition blocks",
      evaluateZap(
        alert("2"),
        covered,
        validateDispositions([entry("1", "2026-11-01")], now).active,
        expected,
      ),
      true,
    ],
    [
      "empty report blocks",
      evaluateZap({ "@version": pins.zap.version }, covered, [], expected),
      true,
    ],
    ["no coverage blocks", evaluateZap(alert("0"), stub, [], expected), true],
    [
      "wrong version blocks",
      evaluateZap({ ...alert("0"), "@version": "0" }, covered, [], expected),
      true,
    ],
  ];
  for (const [name, verdict, shouldFail] of cases)
    if (verdict.failures.length > 0 !== shouldFail)
      fail(
        `ZAP triage self-test "${name}" gave ${JSON.stringify(verdict.failures)}`,
      );
  // Live check against the seeded fixture with the real pinned image.
  // The fixture runs in its own process: the ZAP container is started with
  // spawnSync, which would block an in-process server and starve the scan.
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "0.0.0.0", r));
  const address = probe.address();
  if (!address || typeof address === "string") fail("no fixture port");
  const fixturePort = address.port;
  await new Promise<void>((r) => probe.close(() => r()));
  const server = spawn(
    process.execPath,
    [resolve(root, "security/zap/selftest-fixture.mjs"), String(fixturePort)],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  try {
    await new Promise<void>((ready, reject) => {
      server.once("exit", () => reject(new Error("fixture exited early")));
      server.stdout.once("data", () => ready());
    });
    // The seeded server needs no OpenAPI import; give the hook an empty spec.
    const spec = resolve(outDir, "zap-selftest-openapi.json");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      spec,
      JSON.stringify({
        openapi: "3.0.0",
        info: { title: "seeded", version: "1" },
        paths: {},
      }),
    );
    const { report, coverage } = zapBaseline(
      "zap-selftest",
      `http://127.0.0.1:${fixturePort}`,
      spec,
    );
    const ids = new Set(
      (report.site ?? []).flatMap((s) =>
        (s.alerts ?? []).map((a) => a.pluginid),
      ),
    );
    // 10038: Content Security Policy (CSP) Header Not Set (Medium).
    if (!ids.has("10038"))
      fail(`the seeded fixture did not trip 10038 (saw ${[...ids].join(",")})`);
    const seededExpected = { version: pins.zap.version, minApiUrls: 0 };
    const blocked = evaluateZap(
      report,
      { ...coverage, openapi: [] },
      [],
      seededExpected,
    );
    if (!blocked.failures.some((f) => f.includes("10038")))
      fail("the seeded finding was not blocked by the triage");
    const all = [...ids].map((rule) => entry(rule, "2027-01-01"));
    const cleared = evaluateZap(
      report,
      { ...coverage, openapi: [] },
      all,
      seededExpected,
    );
    if (cleared.failures.some((f) => f.includes("10038")))
      fail("a current disposition did not clear its finding");
    log("ZAP self-test: triage policy holds and the seeded fixture is blocked");
  } finally {
    server.kill();
  }
}

// -------------------------------------------------------------------- main
const commands: Record<string, (argv: string[]) => unknown> = {
  semgrep,
  "semgrep-selftest": semgrepSelftest,
  gitleaks,
  "gitleaks-selftest": gitleaksSelftest,
  zap,
  "zap-selftest": zapSelftest,
  dispositions: dispositionsCommand,
};
if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  const handler = commands[command ?? ""];
  if (!handler) {
    console.error(
      `Usage: security-scans.ts <${Object.keys(commands).join("|")}>`,
    );
    process.exit(2);
  }
  try {
    await handler(rest);
  } catch (error) {
    console.error(
      error instanceof GateError ? `[security] FAIL: ${error.message}` : error,
    );
    process.exit(1);
  }
}
