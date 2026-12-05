// SPDX-License-Identifier: AGPL-3.0-or-later
// Ports shared by the Firefox qualification runner and the native language
// specs, so one environment override moves both.
export const qualificationApiPort = Number(
  process.env.SOURCE_TASTER_Q01_API_PORT ?? "3392",
);
export const qualificationWebPort = Number(
  process.env.SOURCE_TASTER_Q01_WEB_PORT ?? "5392",
);
export const qualificationApiUrl = `http://127.0.0.1:${qualificationApiPort}`;
export const qualificationWebUrl = `http://127.0.0.1:${qualificationWebPort}`;
