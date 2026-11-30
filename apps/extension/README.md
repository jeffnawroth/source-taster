# Source Taster browser extension

One codebase for two targets, `vite build --mode chromium|firefox`. The panel,
the background script and the generated `manifest.json` are bundled from
`src/` and the workspace packages; `extension-config.ts` holds the build-time
configuration.

## Source and licenses

The extension is AGPL-3.0-or-later. Its panel has a "Source and licenses"
entry in the quiet legal row. It opens a dialog that states the licence, links
the source tree of the exact commit the package was built from
(`https://github.com/jeffnawroth/source-taster/tree/<commit>`) and links the
packaged `notices/THIRD-PARTY-NOTICES.txt`.

The commit is a build-time value from `packages/ui/source-revision.ts`:
`SOURCE_TASTER_SOURCE_REVISION` if it is set, otherwise `git rev-parse HEAD`
of the checkout. It must be a full 40-character commit SHA, so a branch name,
a tag or a short SHA fails the build. Neither present fails the build too.
A development build from a checkout with uncommitted changes links its HEAD
commit, which does not hold those changes; the store release refuses such a
source package (see below).

## Firefox source submission (AMO)

Mozilla rebuilds a bundled add-on from submitted source. The source package is
made by the release flow in `scripts/release.ts`; the reviewer instructions
that go into it are `store/README-AMO-REVIEWERS.md`.

Versions:

- Node.js 24.14.0 (`.nvmrc`; `engines` asks for 24.14.0 or newer).
- pnpm 12.15.0 (`packageManager` in the root `package.json`), installed with
  the AMO default npm 11.9.0.

Make the package from a clean checkout of the commit to release, with the
owner's public origins in the environment (`SOURCE_TASTER_EXTENSION_API_URL`,
`_WEBSITE_URL`, and for a hosted build `_SERVICE_URL`, `_MODE`,
`_ACCOUNT_SIGN_IN`, `_SENSITIVE_ACCOUNT_ACTIONS`):

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter='@source-taster/extension^...'
# Both store zips, SHA256SUMS and release.json in apps/extension/dist/release:
pnpm --filter @source-taster/extension release
# The source package (a `git archive` of HEAD plus the reviewer README and
# BUILD-INPUTS.env):
pnpm --filter @source-taster/extension release:source
```

`release:source` refuses a checkout with local changes. `BUILD-INPUTS.env`
holds every variable the store build reads, including
`SOURCE_TASTER_SOURCE_REVISION`, the archived commit: the archive has no
`.git`, and the reviewer's rebuild needs it to produce the same "Source and
licences" link. In a checkout the release refuses a revision that is not the
checked-out commit.

A reviewer runs the commands in `store/README-AMO-REVIEWERS.md` in the
extracted archive: install pnpm 12.15.0, `pnpm install --frozen-lockfile`,
the turbo build of the extension's workspace dependencies, then load
`BUILD-INPUTS.env` and run `pnpm --filter @source-taster/extension release`.

### Reproducibility

The store zips are meant to be byte for byte identical for the same commit
and the same `BUILD-INPUTS.env`: `scripts/zip.ts` sorts the entries and fixes
their timestamps, and `scripts/release.test.ts` rebuilds both targets and
asserts identical bytes. For #270 a rehearsal source package was extracted
into an empty directory on macOS arm64 and rebuilt with the reviewer commands
(`release:rehearsal` instead of `release`, as its `BUILD-INPUTS.env` names
reserved hosts); both zips matched the checkout's SHA-256. The reviewer
README records the earlier rebuild on Ubuntu 24.04 arm64 and macOS arm64.
Known ways to get different bytes:

- A different Node.js or pnpm version, or `pnpm install` without
  `--frozen-lockfile`.
- Different values in `BUILD-INPUTS.env`, including a different
  `SOURCE_TASTER_SOURCE_REVISION`.
- Building from a checkout with local changes instead of the archive.

If a rebuild differs, `release.json` lists the SHA-256 of every file in each
zip, so the differing file can be found.
