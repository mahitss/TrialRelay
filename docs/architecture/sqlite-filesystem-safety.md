# SQLite filesystem safety

Checked on Windows 10, Node.js 24.11.0. Linux coverage is the CI run for this branch.

## What is guaranteed

`validateSqliteDatabase` uses `lstat`. A symbolic link is `invalid_backup` and is not followed. Creating a symlink in this Windows session returned `EPERM`, so that refusal was not executed here. The same test runs in CI.

A missing path stays missing (`missing_database`). A directory is `invalid_backup`. A file the process cannot read is `permission_denied`.

The validator checks the path, then opens SQLite. A test replaces the path in between. The result describes the file SQLite opens, which was the replacement. Node's `DatabaseSync` is not given an already-open file descriptor, so this process cannot bind the classified inode to the connection. The race remains.

## What is not guaranteed

- The bytes cannot change between `lstat` and `open`.
- `immutable=1` sees WAL frames that are only in a sidecar.
- Rename is durable across power loss. That was not tested.
- Windows and Linux rename of an open file behave the same. M009.1 already recorded that Linux can rename an open database and Windows cannot.

Device and inode checks are not used. Windows does not provide the same identity fields, and they would not close the race without a file descriptor SQLite can adopt.
