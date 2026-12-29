// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0030: explicit runtime opt-in, never Measured activation.
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { CheckResponse } from "@source-taster/contract-verification";
import { newAccount, startAccountApi } from "./support/account-api.ts";
import { physicsReference } from "./support/doi-fixtures.ts";
import { testDatabase } from "./support/processes.ts";
import { setupDatabase } from "../scripts/db-setup.ts";

let directory: string;
let auth: string;
const base = {
  NODE_ENV: "production",
  SOURCE_TASTER_MODE: "hosted",
  DATABASE_URL: "postgres://user:pass@127.0.0.1:1/db",
};
const preview = { SOURCE_TASTER_LAUNCH_PROFILE: "public-preview" };
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "st409-preview-"));
  auth = join(directory, "auth.json");
  const own = generateKeyPairSync("ed25519");
  const peer = generateKeyPairSync("ed25519");
  await writeFile(
    auth,
    JSON.stringify({
      serviceOrigin: "https://service.example.invalid",
      serviceIssuer: "https://service.example.invalid",
      verificationAudience: "https://api.example.invalid",
      assertionIssuer: "https://api.example.invalid",
      internalKey: {
        kid: "verification",
        pem: own.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      },
      serviceInternalJwks: {
        keys: [
          {
            ...peer.publicKey.export({ format: "jwk" }),
            kid: "service",
            alg: "EdDSA",
            use: "sig",
          },
        ],
      },
    }),
    { mode: 0o600 },
  );
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

it("keeps hosted startup refused without an explicit preview profile", () => {
  expect(() =>
    loadConfig({ ...base, SOURCE_TASTER_AUTH_CONFIG: auth }),
  ).toThrow(
    "Hosted activation requires an eligible exact Measured configuration (#94). Uncalibrated or absent measurements cannot serve users.",
  );
});

it("admits hosted public preview with valid authority configuration", () => {
  expect(
    loadConfig({ ...base, ...preview, SOURCE_TASTER_AUTH_CONFIG: auth }),
  ).toMatchObject({
    mode: "hosted",
    hosted: { serviceOrigin: "https://service.example.invalid" },
    launchProfile: "public-preview",
  });
});

it.each([
  ["semanticscholar", "SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED", "true"],
  ["ai-extraction", "SOURCE_TASTER_AI_EXTRACTION", "adapter.ts"],
] as const)(
  "refuses route %s at startup while it has no rights record",
  (route, name, value) => {
    expect(() =>
      loadConfig({
        ...base,
        ...preview,
        SOURCE_TASTER_AUTH_CONFIG: auth,
        SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
        [name]: value,
      }),
    ).toThrow(
      `Route ${route} has no rights record and cannot be enabled (ADR-0030).`,
    );
  },
);

it("admits Europe PMC and arXiv, whose rights records exist", () => {
  expect(
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
      SOURCE_TASTER_ARXIV_ENABLED: "true",
    }),
  ).toMatchObject({ europepmcEnabled: true, arxivEnabled: true });
});

it("admits OpenAlex, web pages and the Internet Archive once their records exist (#390, #140)", () => {
  expect(
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
      SOURCE_TASTER_OPENALEX_ENABLED: "true",
      SOURCE_TASTER_URL_ENABLED: "true",
      SOURCE_TASTER_INTERNETARCHIVE_ENABLED: "true",
    }),
  ).toMatchObject({
    openalexEnabled: true,
    urlEnabled: true,
    internetarchiveEnabled: true,
  });
});

it("refuses the Internet Archive at startup unless paid Plans are explicitly inactive (#140)", () => {
  for (const paid of [{}, { SOURCE_TASTER_PAID_PLANS_ACTIVE: "true" }])
    expect(() =>
      loadConfig({
        ...base,
        ...preview,
        SOURCE_TASTER_AUTH_CONFIG: auth,
        ...paid,
        SOURCE_TASTER_INTERNETARCHIVE_ENABLED: "true",
      }),
    ).toThrow(
      "The Internet Archive is allowed only while no paid Plan is active: set SOURCE_TASTER_PAID_PLANS_ACTIVE=false (ADR-0030).",
    );
});

// #481/#486: the non-public preview runs with the placeholder contact and
// sends none; a real address identifies the Operator; anything else is a typo.
it("reads the User-Agent contact: placeholder sends none, an address is used, malformed is refused", () => {
  const load = (contact?: string) =>
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      ...(contact === undefined
        ? {}
        : { SOURCE_TASTER_USER_AGENT_CONTACT: contact }),
    });
  expect(load().userAgentContact).toBeUndefined();
  expect(load("contact@example.invalid").userAgentContact).toBeUndefined();
  expect(load("operator@source-taster.test").userAgentContact).toBe(
    "operator@source-taster.test",
  );
  for (const malformed of ["operator", "a@b", "someone@example.com"])
    expect(() => load(malformed)).toThrow(
      "SOURCE_TASTER_USER_AGENT_CONTACT must be a contact email address.",
    );
});

it.each([undefined, "true", "yes"])(
  "refuses hosted Google Books unless paid Plans are explicitly inactive (%j)",
  (paidPlansActive) => {
    expect(() =>
      loadConfig({
        ...base,
        ...preview,
        SOURCE_TASTER_AUTH_CONFIG: auth,
        SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
        ...(paidPlansActive === undefined
          ? {}
          : { SOURCE_TASTER_PAID_PLANS_ACTIVE: paidPlansActive }),
      }),
    ).toThrow(
      "Google Books is allowed only while no paid Plan is active: set SOURCE_TASTER_PAID_PLANS_ACTIVE=false (ADR-0030).",
    );
  },
);

it("keeps a public hosted runtime refused without a passed Measured configuration, whatever routes have rights", () => {
  expect(() =>
    loadConfig({
      ...base,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
      SOURCE_TASTER_ARXIV_ENABLED: "true",
    }),
  ).toThrow(
    "Hosted activation requires an eligible exact Measured configuration (#94).",
  );
});

it("keeps production DOI preview refused without the profile", () => {
  expect(() =>
    loadConfig({
      ...base,
      SOURCE_TASTER_MODE: "standalone",
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
    }),
  ).toThrow(
    "Uncalibrated DOI rules cannot be released or activated. #94 qualification is required.",
  );
});

it("admits uncalibrated DOI and bibliographic search in production public preview", () => {
  expect(
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
    }),
  ).toMatchObject({ doiPreview: true, bibliographicPreview: true });
});

it("allows HSTS at the hosted preview HTTPS edge", () => {
  expect(
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
      SOURCE_TASTER_HSTS: "enabled",
    }).hsts,
  ).toBe(true);
});

it("keeps HSTS refused for standalone DOI and website loopback previews", () => {
  for (const settings of [
    {
      SOURCE_TASTER_MODE: "standalone",
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
    },
    { SOURCE_TASTER_MODE: "hosted", SOURCE_TASTER_WEBSITE_MODE: "preview" },
  ])
    expect(() =>
      loadConfig({
        ...base,
        ...preview,
        NODE_ENV: "test",
        SOURCE_TASTER_AUTH_CONFIG: auth,
        SOURCE_TASTER_HSTS: "enabled",
        ...settings,
      }),
    ).toThrow(
      "HSTS belongs to the hosted HTTPS edge, not to a loopback preview.",
    );
});

it("keeps authority configuration mandatory in the public preview", () => {
  expect(() => loadConfig({ ...base, ...preview })).toThrow(
    "Hosted mode needs a valid SOURCE_TASTER_AUTH_CONFIG with distinct internal signing and service public keys.",
  );
});

it("keeps bibliographic preview dependent on DOI preview", () => {
  expect(() =>
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
    }),
  ).toThrow(
    "Bibliographic search requires the uncalibrated development profile.",
  );
});

it("keeps production fixture endpoint overrides refused", () => {
  expect(() =>
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
      SOURCE_TASTER_CROSSREF_BASE_URL: "http://127.0.0.1:1234",
    }),
  ).toThrow(
    "Fixture endpoint overrides are loopback-only in the development preview.",
  );
});

it("refuses an AI extraction setting even when empty", () => {
  expect(() =>
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      SOURCE_TASTER_AI_EXTRACTION: "",
    }),
  ).toThrow(
    "Route ai-extraction has no rights record and cannot be enabled (ADR-0030).",
  );
});

it.each([
  "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
  "SOURCE_TASTER_QUALITY_EXTRACTION",
])("refuses %s next to the public preview profile", (name) => {
  expect(() =>
    loadConfig({
      ...base,
      ...preview,
      SOURCE_TASTER_AUTH_CONFIG: auth,
      [name]: "",
    }),
  ).toThrow(
    `Public preview runs without a Measured configuration: unset ${name} (ADR-0030).`,
  );
});

it.each(["", "public-prevew", "Public-Preview"])(
  "keeps hosted startup refused for the launch profile %j",
  (profile) => {
    expect(() =>
      loadConfig({
        ...base,
        SOURCE_TASTER_AUTH_CONFIG: auth,
        SOURCE_TASTER_LAUNCH_PROFILE: profile,
      }),
    ).toThrow(
      "Hosted activation requires an eligible exact Measured configuration (#94).",
    );
  },
);

it.each(["", "public-prevew", "production"])(
  "refuses an unknown runtime launch profile %j",
  (profile) => {
    expect(() =>
      loadConfig({
        ...base,
        SOURCE_TASTER_MODE: "standalone",
        SOURCE_TASTER_LAUNCH_PROFILE: profile,
      }),
    ).toThrow("SOURCE_TASTER_LAUNCH_PROFILE must be public-preview or unset.");
  },
);

it("serves uncalibrated Check results through the hosted web and worker without a Measured configuration", async () => {
  const database = testDatabase();
  await setupDatabase(database.adminUrl, database.appUrl);
  const api = await startAccountApi({
    database,
    runtimePreview: true,
    worker: true,
    // Below 32768, where Linux starts to hand out ports to outgoing connections.
    apiPort: 28112,
    servicePort: 28113,
  });
  try {
    // A provider edge reaches the container interface, not its loopback socket.
    const external = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === "IPv4" && !address.internal);
    if (external) {
      const edgeUrl = new URL(api.apiUrl);
      edgeUrl.hostname = external.address;
      expect(
        (
          await fetch(`${edgeUrl.origin}/health`, {
            signal: AbortSignal.timeout(2000),
          })
        ).status,
      ).toBe(200);
    }
    const account = newAccount();
    const headers = {
      authorization: `Bearer ${api.token(account)}`,
      "content-type": "application/json",
    };
    const response = await fetch(`${api.apiUrl}/v1/checks`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: physicsReference }),
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("strict-transport-security")).toBe(
      "max-age=31536000",
    );
    const created = CheckResponse.parse(await response.json()).data;
    const read = async () =>
      CheckResponse.parse(
        await (
          await fetch(`${api.apiUrl}/v1/checks/${created.id}`, { headers })
        ).json(),
      ).data;
    await expect.poll(async () => (await read()).state).toBe("ended");
    const ended = await read();
    expect(ended.measuredConfigurationId).toBeUndefined();
    expect(ended.references[0]!.results.at(-1)).toMatchObject({
      outcome: {
        kind: "verdict",
        verdict: "correct",
        scoringRules: { calibration: "calibrated" },
      },
    });
    expect(
      ended.references[0]!.results.at(-1)!.measuredConfigurationId,
    ).toBeUndefined();
    expect(api.state.authorityCalls).toContainEqual({
      kind: "work",
      permission: "check:create",
    });
    expect(
      api.state.quotaCalls.some((call) => call.path.endsWith("/reserve")),
    ).toBe(true);
    api.state.allowed = false;
    expect(
      (await fetch(`${api.apiUrl}/v1/checks/${created.id}`, { headers }))
        .status,
    ).toBe(403);
  } finally {
    await api.stop();
  }
});
