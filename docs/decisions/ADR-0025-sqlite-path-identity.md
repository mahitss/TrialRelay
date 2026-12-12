# ADR-0025: SQLite path identity

- Status: Accepted. The race is retained.
- Date: 2026-12-13

## Context

Classification uses `lstat`. Open uses a path. `node:sqlite` `DatabaseSync` does not take an existing file descriptor in this codebase.

## Options

A. Open by file descriptor. Not available on the `DatabaseSync` constructor this process uses.

B. Keep the path open and document the gap.

C. Fail closed whenever identity cannot be proven. That would reject every file, because identity cannot be proven with the current API.

## Decision

Option B. Validation describes the file SQLite opens. A symlink is not followed when `lstat` sees one. The gap between `lstat` and open remains. `immutable=1` stays the snapshot open and is not treated as a fix for path replacement or for uncheckpointed WAL frames.

## Consequences

A caller who can replace the path can change which bytes are validated. Backup files should be written by `backup()` into a directory the operator controls. This record is not a claim that the race is closed.
