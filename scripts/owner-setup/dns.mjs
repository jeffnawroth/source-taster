#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Owner wizard helper (#258): read-only check of the public DNS records.
//   node dns.mjs <domain> <host IPv4 or ''> [DKIM name as Scaleway shows it]
// Without an address, only the app and account records are left out.
import { Resolver } from "node:dns/promises";
import { pathToFileURL } from "node:url";

const spf = (list) => list.filter((text) => /^v=spf1(\s|$)/i.test(text));
const host = (name) => name.toLowerCase().replace(/\.$/, "");
const BLACKHOLE = "blackhole.tem.scaleway.com";

/** Scaleway may show the name in full, or relative to the zone or subdomain. */
export function dkimName(shown, domain) {
  const name = host(shown);
  if (name.endsWith(`.${domain}`)) return name;
  return name.endsWith("._domainkey.mail")
    ? `${name}.${domain}`
    : `${name}.mail.${domain}`;
}

/** found: record values by key. Returns [label, ok] pairs. */
export function evaluate(domain, ip, found) {
  const mail = `mail.${domain}`;
  return [
    ...(ip
      ? ["app", "account"].flatMap((name) => [
          [`${name}.${domain} points only at ${ip}`, found[name].join() === ip],
          [`${name}.${domain} has no AAAA record`, !found[`${name}6`].length],
        ])
      : []),
    [
      `${mail} has one SPF record with Scaleway`,
      spf(found.mailSpf).length === 1 &&
        spf(found.mailSpf)[0].includes("include:_spf.tem.scaleway.com"),
    ],
    [
      `${mail} has the DKIM record from Scaleway`,
      found.dkim.some((text) => /(^|;)\s*p=[A-Za-z0-9+/]/.test(text)),
    ],
    [
      `_dmarc.${mail} exists`,
      found.mailDmarc.some((text) => text.startsWith("v=DMARC1")),
    ],
    [
      `${mail} has only the MX record ${BLACKHOLE}`,
      found.mailMx.map(host).join() === BLACKHOLE,
    ],
    // A foreign MX beside the mailbox's own would swallow part of its mail.
    [
      `${domain} receives mail only at iCloud (MX)`,
      found.mx.length > 0 &&
        found.mx.every((name) => host(name).endsWith(".icloud.com")),
    ],
    [
      `${domain} still has its one SPF record for iCloud`,
      spf(found.rootTxt).length === 1 &&
        spf(found.rootTxt)[0].includes("include:icloud.com"),
    ],
    [`api.${domain} still answers`, found.api.length > 0],
  ];
}

async function query(resolver, name, type) {
  try {
    return (await resolver.resolve(name, type)).map((r) =>
      Array.isArray(r) ? r.join("") : (r.exchange ?? r),
    );
  } catch (error) {
    if (["ENODATA", "ENOTFOUND"].includes(error.code)) return [];
    throw error;
  }
}

/** Asks the zone's own name servers, so a corrected record shows at once. */
async function zoneResolver(system, domain) {
  try {
    const zone = new Resolver({ timeout: 4000, tries: 2 });
    const names = await system.resolveNs(domain);
    zone.setServers(
      (await Promise.all(names.map((n) => system.resolve4(n)))).flat(),
    );
    await zone.resolve(domain, "NS");
    return zone;
  } catch {
    return system; // some networks allow only their own resolver
  }
}

async function main([domain, ip, dkim]) {
  const system = new Resolver({ timeout: 4000, tries: 2 });
  const zone = await zoneResolver(system, domain);
  const names = {
    app: [zone, `app.${domain}`, "A"],
    app6: [zone, `app.${domain}`, "AAAA"],
    account: [zone, `account.${domain}`, "A"],
    account6: [zone, `account.${domain}`, "AAAA"],
    mailSpf: [zone, `mail.${domain}`, "TXT"],
    mailMx: [zone, `mail.${domain}`, "MX"],
    mailDmarc: [zone, `_dmarc.mail.${domain}`, "TXT"],
    rootTxt: [zone, domain, "TXT"],
    mx: [zone, domain, "MX"],
    api: [system, `api.${domain}`, "A"], // can be an alias into another zone
  };
  if (dkim) names.dkim = [zone, dkimName(dkim, domain), "TXT"];
  const found = Object.fromEntries(
    await Promise.all(
      Object.entries(names).map(async ([key, args]) => [
        key,
        await query(...args),
      ]),
    ),
  );
  const checks = evaluate(domain, ip, { dkim: [], ...found });
  for (const [label, ok] of checks)
    console.log(`  ${ok ? "ok   " : "FAIL "} ${label}`);
  if (dkim) console.log(`        DKIM name checked: ${names.dkim[1]}`);
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
