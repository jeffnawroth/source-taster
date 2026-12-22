// SPDX-License-Identifier: AGPL-3.0-or-later
// What the running Scoring rules report about their ADR-0025 calibration.
// The release check reads this value from the code, never from a measurement
// log (#94). "calibrated" since the launch calibration of 22 December 2026
// (#485), which selected the shipped comparison parameters. It says nothing
// about the Quality gate: only a passed measurement (ADR-0006) and the
// activation (#114) let a configuration serve.
export const scoringRulesCalibration: "uncalibrated" | "calibrated" =
  "calibrated";
