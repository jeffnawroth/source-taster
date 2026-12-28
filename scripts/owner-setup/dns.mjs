#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Owner wizard helper (#258): read-only check of the public DNS records.
//   node dns.mjs <domain> <host IPv4>
import { Resolver } from "node:dns/promises";

const [domain, ip] = process.argv.slice(2);
const resolver = new Resolver({ timeout: 4000, tries: 2 });
const query = async (name, type) => {
  try {
    return (await resolver.resolve(name, type)).map((r) =>
      Array.isArray(r) ? r.join("") : (r.exchange ?? r),
    );
  } catch (error) {
    if (["ENODATA", "ENOTFOUND"].includes(error.code)) return [];
    throw error;
  }
};
const names = {
  app: [`app.${domain}`, "A"],
  app6: [`app.${domain}`, "AAAA"],
  mailSpf: [`mail.${domain}`, "TXT"],
  mailDmarc: [`_dmarc.mail.${domain}`, "TXT"],
  rootTxt: [domain, "TXT"],
  mx: [domain, "MX"],
  api: [`api.${domain}`, "A"],
};
const found = Object.fromEntries(
  await Promise.all(
    Object.entries(names).map(async ([key, args]) => [
      key,
      await query(...args),
    ]),
  ),
);
const spf = (list) => list.filter((text) => /^v=spf1(\s|$)/i.test(text));
const checks = [
  [`app.${domain} points only at ${ip}`, found.app.join() === ip],
  [`app.${domain} has no AAAA record`, found.app6.length === 0],
  [
    `mail.${domain} has one SPF record with Scaleway`,
    spf(found.mailSpf).length === 1 &&
      found.mailSpf.some((t) => t.includes("tem.scaleway.com")),
  ],
  [
    `_dmarc.mail.${domain} exists`,
    found.mailDmarc.some((t) => t.startsWith("v=DMARC1")),
  ],
  [
    `${domain} still has exactly one SPF record`,
    spf(found.rootTxt).length === 1,
  ],
  [`${domain} still receives mail (MX)`, found.mx.length > 0],
  [`api.${domain} still answers`, found.api.length > 0],
];
for (const [label, ok] of checks)
  console.log(`  ${ok ? "ok   " : "FAIL "} ${label}`);
process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
