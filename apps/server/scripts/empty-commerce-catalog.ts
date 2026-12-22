// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * `GET /v1/commerce/catalog` of a service that sells nothing. Google Books runs
 * only while that is so; the measuring tools serve this on loopback.
 */
export const commerceCatalogPath = "/v1/commerce/catalog";
export const emptyCommerceCatalog = {
  quota: null,
  data: {
    packs: [],
    pro: [],
    legal: { version: "", terms: "", consent: "", withdrawal: "" },
  },
};
