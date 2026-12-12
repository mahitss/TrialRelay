# M007 — SQLite transactional spike

Status: Local spike. Not merged. Not a production store. Not Forge.

## Baseline

`origin/main` is `3e765b33e3167670b43f9010582b8f31767db338`, the merge of pull request #21 on 2026-12-12. M002.1 remains partial. M002.2 remains blocked.

## Driver

`better-sqlite3` 11.10.0 was not added. pnpm refused its native build script (`ERR_PNPM_IGNORED_BUILDS`). The spike uses Node.js 24.11.0 `node:sqlite`, which embeds SQLite 3.50.4 and warns that the API is experimental.

## Verdict

**CONDITIONAL GO** for a local transactional adapter only.

Cross-process tests showed one winner for same-version evidence review, activation, site codes, and idempotency. Rollback, crash-before-commit, and corrupt-file rejection were observed. Independent audit custody and a non-experimental driver are unresolved, so this is not a production selection and not a Forge result.
