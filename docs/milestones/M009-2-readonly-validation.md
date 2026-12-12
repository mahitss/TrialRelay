# M009.2 — Read-only validation

Status: Merged. Pull request #27. Merge commit `a6622654870d0854e5c5a47c30d92bfda56cfd57` on 2026-12-12. CI runs [49006346472](https://github.com/mahitss/TrialRelay/actions/runs/49006346472) and [49006366379](https://github.com/mahitss/TrialRelay/actions/runs/49006366379) passed. Not a production system. The SQLite driver remains experimental. Stable-driver selection remains NO-GO.

## Baseline

M009.1 is merged as pull request #26, commit `cf873c55c8e639701ff2138933cf040379db3b05`.

## Defect

`validateSqliteDatabase` used `new DatabaseSync(path)` with the default writable open. On Node.js 24.11.0 that creates an empty database when the path is missing. A malformed schema could also throw a SQLite exception instead of returning a code.

## Open strategy

The validator requires a regular file, then opens a `file:` URL with `immutable=1` and `DatabaseSync`'s `readOnly: true`. A missing path stays missing. A directory is `invalid_backup` and is not opened. A file the process cannot read is `permission_denied`. This was checked with an `icacls` deny on Windows. The open does not add `-wal` or `-shm` files.

`immutable=1` does not read WAL frames that exist only in a sidecar. Files produced by `backup()` are complete database files. Another process can still replace the path between the existence check and the open. That limit is not a stronger snapshot guarantee.

## Results

`null` means the version-2 column list, integrity check, foreign keys, and local audit chain all passed. Other expected failures are `missing_database`, `permission_denied`, `invalid_backup`, `integrity_failed`, `unsupported_schema`, `malformed_schema`, `foreign_key_violation`, and `invalid_audit_chain`. Version 1 and version 3 stay `unsupported_schema` and are not migrated.

An injected defect throws `sqlite_validation_defect` and still closes the connection. The message is that code. The cause stays on the error for the person running the test.

A rewritten audit event whose hash is also rewritten still verifies. That limit is unchanged. There is no external audit authority.

Failed validation leaves source and destination bytes in place, does not create an empty database, and does not delete holding files or install markers. A later restore of a valid backup still succeeds after those markers are gone. A backup that fails validation does not replace the previous backup.

## Non-production

No issuer, deployment, listener, or new SQLite package was added.
