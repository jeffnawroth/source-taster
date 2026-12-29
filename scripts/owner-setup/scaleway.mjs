#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Owner wizard helper (#258): export bucket and least-privilege keys at
// Scaleway. The Owner's temporary key arrives as SCW_ACCESS_KEY and
// SCW_SECRET_KEY in the environment, never in argv.
//
//   node scaleway.mjs bucket            bucket, Object Lock and lifecycle; safe to repeat
//   node scaleway.mjs key writer|restore|smtp   one application, policy and key
//   node scaleway.mjs qualify           the backup job's own policy check (AWS_* key)
//   node scaleway.mjs revoke            deletes the temporary key itself
import { createHash, createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { storage } from "../../apps/server/ops/storage.mjs";

const REGION = "fr-par";
const S3 = `https://s3.${REGION}.scw.cloud`;
const API = "https://api.scaleway.com";
// No set may delete objects. ObjectsWrite can lengthen a COMPLIANCE lock but
// never shorten it, so a stolen writer key cannot remove an export.
export const ROLES = {
  writer: [
    "ObjectStorageBucketsRead",
    "ObjectStorageObjectsRead",
    "ObjectStorageObjectsWrite",
  ],
  restore: ["ObjectStorageBucketsRead", "ObjectStorageObjectsRead"],
  smtp: ["TransactionalEmailEmailSmtpCreate"],
};
const hash = (algorithm, data, encoding) =>
  createHash(algorithm).update(data).digest(encoding);

/** Signed S3 bucket request. storage.mjs keeps its signer private. */
export async function s3(
  { accessKey, secretKey, endpoint = S3 },
  method,
  bucket,
  { subresource, body = "", headers = {}, allow = [] } = {},
) {
  const url = new URL(`/${bucket}`, endpoint);
  if (subresource) url.search = `?${subresource}=`;
  const time = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const payload = hash("sha256", body, "hex");
  const all = {
    ...headers,
    ...(body && { "content-md5": hash("md5", body, "base64") }),
    host: url.host,
    "x-amz-content-sha256": payload,
    "x-amz-date": time,
  };
  const names = Object.keys(all).sort();
  const canonical = [
    method,
    url.pathname,
    url.search.slice(1),
    ...names.map((name) => `${name}:${all[name]}`),
    "",
    names.join(";"),
    payload,
  ].join("\n");
  const scope = [time.slice(0, 8), REGION, "s3", "aws4_request"];
  const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
  const key = scope.reduce(hmac, `AWS4${secretKey}`);
  const signature = hmac(
    key,
    `AWS4-HMAC-SHA256\n${time}\n${scope.join("/")}\n${hash("sha256", canonical, "hex")}`,
  ).toString("hex");
  const response = await fetch(url, {
    method,
    headers: {
      ...all,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope.join("/")}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
    },
    body: body || undefined,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  if (!response.ok && !allow.includes(response.status))
    throw Error(
      `object storage refused ${method} ${subresource ?? "bucket"}: ${text.match(/<Code>([^<]+)/)?.[1] ?? response.status}`,
    );
  return { status: response.status, text };
}

export async function prepareBucket(credentials, bucket) {
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(bucket ?? ""))
    throw Error(
      "BACKUP_BUCKET must be 3-63 lowercase letters, digits or hyphens",
    );
  const call = (...args) => s3(credentials, ...args);
  const head = await call("HEAD", bucket, { allow: [403, 404] });
  if (head.status === 403)
    throw Error(
      "that bucket name belongs to someone else, or the key is for another project",
    );
  if (head.status === 404)
    await call("PUT", bucket, {
      body: `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${REGION}</LocationConstraint></CreateBucketConfiguration>`,
      headers: { "x-amz-bucket-object-lock-enabled": "true" },
    });
  // No default retention: each export sets its own 312-hour COMPLIANCE lock.
  const lock = await call("GET", bucket, {
    subresource: "object-lock",
    allow: [404],
  });
  if (!lock.text.includes("<ObjectLockEnabled>Enabled<"))
    throw Error("the bucket exists without Object Lock; choose a new name");
  // Object Lock implies versioning; set it only if the provider did not.
  const versioning = await call("GET", bucket, { subresource: "versioning" });
  if (!versioning.text.includes("<Status>Enabled<"))
    await call("PUT", bucket, {
      subresource: "versioning",
      body: `<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>`,
    });
  await call("PUT", bucket, {
    subresource: "lifecycle",
    body: `<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Rule><ID>exports-13-days</ID><Filter><Prefix></Prefix></Filter><Status>Enabled</Status><Expiration><Days>13</Days></Expiration><NoncurrentVersionExpiration><NoncurrentDays>1</NoncurrentDays></NoncurrentVersionExpiration></Rule></LifecycleConfiguration>`,
  });
}

export function client(secret, base = API) {
  return async (method, path, body) => {
    const response = await fetch(base + path, {
      method,
      headers: { "x-auth-token": secret, "content-type": "application/json" },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Error(
        `Scaleway refused ${method} ${path.split("?")[0]}: ${data.message ?? response.status}`,
      );
    return data;
  };
}

export async function createKey(api, project, role) {
  if (!Object.hasOwn(ROLES, role)) throw Error("unknown key role");
  const name = `source-taster-${role}`;
  const { organization_id } = await api(
    "GET",
    `/account/v3/projects/${project}`,
  );
  const query = `organization_id=${organization_id}&page_size=100`;
  const iam = "/iam/v1alpha1";
  const application =
    (await api("GET", `${iam}/applications?${query}`)).applications.find(
      (a) => a.name === name,
    ) ??
    (await api("POST", `${iam}/applications`, {
      name,
      organization_id,
      description: "Source Taster preview (#258)",
    }));
  const policies = (await api("GET", `${iam}/policies?${query}`)).policies;
  if (!policies.some((p) => p.application_id === application.id))
    await api("POST", `${iam}/policies`, {
      name,
      organization_id,
      description: "Source Taster preview (#258)",
      application_id: application.id,
      rules: [{ permission_set_names: ROLES[role], project_ids: [project] }],
    });
  return api("POST", `${iam}/api-keys`, {
    application_id: application.id,
    default_project_id: project,
    description: name,
  });
}

async function main([command, role]) {
  const env = process.env;
  if (command === "qualify") {
    // Scaleway: a new Object Storage permission can take five minutes to apply.
    const target = storage({ endpoint: S3, bucket: env.BACKUP_BUCKET });
    const start = Date.now();
    for (let attempt = 1; ; attempt++)
      try {
        return await target.qualify();
      } catch (error) {
        const refused = error.message === "storage-request";
        if (!refused || Date.now() - start > 6 * 60_000) throw error;
        if (attempt === 1)
          console.error(
            "  Waiting until the new key works. This can take up to six minutes.",
          );
        await new Promise((resolve) => setTimeout(resolve, 10_000));
      }
  }
  const { SCW_ACCESS_KEY: accessKey, SCW_SECRET_KEY: secretKey } = env;
  if (!accessKey || !secretKey)
    throw Error("the temporary Scaleway key is missing");
  const api = client(secretKey);
  if (command === "bucket")
    await prepareBucket({ accessKey, secretKey }, env.BACKUP_BUCKET);
  else if (command === "key") {
    const key = await createKey(api, env.SCW_PROJECT_ID, role);
    console.log(`ACCESS_KEY=${key.access_key}\nSECRET_KEY=${key.secret_key}`);
  } else if (command === "revoke")
    await api("DELETE", `/iam/v1alpha1/api-keys/${accessKey}`);
  else throw Error("usage: scaleway.mjs bucket|key <role>|qualify|revoke");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
