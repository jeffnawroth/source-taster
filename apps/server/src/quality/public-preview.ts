// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0030 boundary shared by release and runtime guards.
//
// Since #480 the `public-preview` profile is a non-public pre-launch mode: it
// runs the uncalibrated configuration on the real host for pre-launch work
// (#278's live fifty-Check run, the restore drill) and may not serve the
// public. A public release and a hosted public runtime require a passed
// Measured configuration (#114). The name is kept so that the stack, the
// workflows and the signed configurations need no rename.
export const previewProfile = "public-preview" as const;
