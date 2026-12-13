# SQLite operation locks

Backup and restore create `destination.tr-operation` with an exclusive create. The file is:

```text
trialrelay-operation-lock-v1
<64 hex token>
<pid>
backup-or-restore
```

The token is random. The pid is recorded and is not proof of ownership, because a pid can be reused.

Release reads the file and deletes it only when the magic and token match the token this call created. It reads again after a test seam that runs between that check and `unlink`. If the second read does not match, the file is not removed. A missing, replaced, modified, or unreadable lock is left as it is. A successful install whose lock no longer matches returns `lock_not_owned`. The next open stays `sqlite_recovery_required` while that file remains.

M010.3 looked for a compare-and-unlink in `node:fs`. There is not one on Windows or Linux. `unlinkSync` removes a directory entry by path. Opening the file and then unlinking the path can still remove a different file if the name is replaced after the last successful read. That last pair of calls is not atomic. No native package was added. The adapter still does not delete a lock when the read fails, and it does not delete locks by age or by pid.

There is no age-based deletion. A process that exits leaves the lock. An operator has to identify it. Do not delete it only because the pid looks old.
