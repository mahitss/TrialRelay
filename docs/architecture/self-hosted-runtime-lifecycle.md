# Self-hosted runtime lifecycle

Designed for a future Node process. No public listener was added. The command center remains the loopback JSON demo.

| Step        | Behavior                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup     | Require Node 24 or newer, a database path, and a mode. Refuse to listen if the path is missing, the file is not a database, the schema version is unsupported, or `integrity_check` is not ok. |
| Migration   | `openSqliteDatabase` applies the existing v1-to-v2 migration inside a transaction. A throw leaves the prior version.                                                                           |
| Requests    | One connection. `transact` queues work on that connection. A second OS process waits on SQLite's lock up to `busy_timeout`.                                                                    |
| Shutdown    | Stop accepting work, `ROLLBACK` if `isTransaction` is true, then `close()`. A study inserted in a transaction that is still open at `close()` is absent after reopen.                          |
| Kill        | Exit after `INSERT` and before `COMMIT` leaves the row absent. Exit after `COMMIT` keeps the row. That second case is the M007 crash test.                                                     |
| Restart     | Open the same file. Schema version 2 and `integrity_check` ok were observed after the kill test.                                                                                               |
| Health      | Readiness is a successful open plus integrity and schema checks. Liveness is the process. Neither is an HTTP route in this milestone.                                                          |
| Diagnostics | Client responses stay on the existing error codes. Logs must not include stack traces, database paths, session cookies, or request bodies.                                                     |
| Secrets     | An issuer client secret would be an environment variable or an operator file outside git. None is set.                                                                                         |

Database-open failure is the existing throw from `node:sqlite` on a file that is not a database. Lock contention after `busy_timeout` is `database is locked`. An uncertain commit stays `sqlite_commit_acknowledged` or `sqlite_commit_unknown` and is not reported as a fresh success.
