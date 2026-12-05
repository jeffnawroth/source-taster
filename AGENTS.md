# AGENTS.md

## Greenfield

Hard boundary: the predecessor `jeffnawroth/source-taster-legacy` and any local copy of it are out of scope. Leave them unread, uncloned, and out of subagent briefs. When a decision seems to need the old code, ask the user.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for `jeffnawroth/source-taster` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Go-live boundary

Filing, labelling or splitting an issue before launch: new findings default to `post-launch`; `go-live` needs a named criterion. See `docs/agents/go-live.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
