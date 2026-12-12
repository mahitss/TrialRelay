# SQLite adapter

Status: Local spike on Node.js 24.11.0, SQLite 3.50.4, driver `node:sqlite`. The driver API is marked experimental by Node. No extra npm package was added.

`openSqliteDatabase` implements `OperationalDatabase.transact`. Each call runs `BEGIN IMMEDIATE` and either `COMMIT` or `ROLLBACK`. Calls on one connection are ordered so a second call does not start a nested transaction. Exclusion between connections and processes is SQLite's lock, with `busy_timeout` of 5000 ms and WAL journaling.

The adapter does not replace the JSON demo file. The command center still uses JSON.

A thrown error before commit rolls the transaction back (`not_committed`). A returned result means the commit finished (`committed`). This adapter does not use `committed_follow_up_required`. A crash after a successful commit leaves the row. A crash before commit leaves no row. A client timeout is not treated as proof of rollback.
