// SPDX-License-Identifier: AGPL-3.0-or-later
// #265: the shell's CSP has no `'unsafe-eval'`. Zod probes `new Function` to
// decide whether to compile fast parsers; under the CSP the probe throws and
// is caught, but Chromium still reports it as a violation. Jitless mode skips
// the probe. Zod reads the setting when each object schema is created, so
// this module is the first import of main.tsx, ahead of every contract.
import { z } from "zod";

z.config({ jitless: true });
