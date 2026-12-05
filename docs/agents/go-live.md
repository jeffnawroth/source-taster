# Go-live triage

Applies in both `source-taster` and `source-taster-service` until launch. The criteria G1–G7 and the reasons are in [`../go-live.md`](../go-live.md).

## When you file an issue

1. Label it `post-launch`. This is the default, also for findings made while working on a `go-live` issue.
2. Label it `go-live` instead only when it meets a criterion. Then:
   - add a line `Go-live: G<n>, <one-line reason>` at the top of the body (or name the must requirement, Q gate or release check);
   - add `ready-for-agent` or `ready-for-human`;
   - set the **Go-Live** milestone.
3. In the public repo, describe a private finding by aggregate and reference only.

## When you work on a `go-live` issue

- Split off any part that meets no criterion as a new `post-launch` issue, so the go-live issue can close.
- When the next step needs the owner, switch to `ready-for-human` and say in a comment exactly what they have to do.

## When a classification is unclear

Keep `post-launch`, comment with the criterion you think might apply, and ask the owner. Only the owner moves a `post-launch` issue to `go-live` without a criterion.
