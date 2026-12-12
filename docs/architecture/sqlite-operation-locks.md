# SQLite operation locks

Backup and restore create `destination.tr-operation` with an exclusive create. The file is:

```text
trialrelay-operation-lock-v1
<64 hex token>
<pid>
backup-or-restore
```

The token is random. The pid is recorded and is not proof of ownership, because a pid can be reused.

Release reads the file and deletes it only when the magic and token match the token this call created. It reads again after a test seam that runs between that check and `unlink`. If the second read does not match, the file is not removed. The read and the unlink are still separate system calls, so a replacement in that last gap is not proven impossible. A missing, replaced, modified, or unreadable lock is left as it is. A successful install whose lock no longer matches returns `lock_not_owned`. The next open stays `sqlite_recovery_required` while that file remains.

There is no age-based deletion. A process that exits leaves the lock. An operator has to identify it. Do not delete it only because the pid looks old.
