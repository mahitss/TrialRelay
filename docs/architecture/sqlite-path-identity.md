# SQLite path identity

`validateSqliteDatabase` calls `lstat`, then opens a `file:` URL. Those are two steps. A test seam, `beforeOpen`, runs between them.

On this adapter the result is the file SQLite opens, not the file that was classified. Replacing a valid database with an empty database in that gap returns `invalid_backup`. That is the M010 test `replacing the path after classification is the file SQLite opens`.

`DatabaseSync` is not given an already-open file descriptor. This runtime therefore cannot bind the classified inode to the connection. `immutable=1` does not close that gap, and it still does not read WAL frames that exist only in a sidecar.

A symlink is refused by `lstat` when one can be created. This Windows token returned `EPERM` from `symlinkSync`, so that refusal was not executed here.

The threat that remains is a local process that can replace the path in that gap. The validator does not claim the path is stable.
