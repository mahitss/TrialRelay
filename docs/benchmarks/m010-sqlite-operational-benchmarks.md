# M010 SQLite measurements

One Windows 10 run, Node.js 24.11.0, `node:sqlite` 3.50.4. Not a capacity claim. CI does not run this script. Each size is one sample, so p50, p95, and p99 are not reported.

| Studies | Create ms | Backup ms | Backup bytes | Validate ms | Restore ms | Heap bytes |
| ------- | --------- | --------- | ------------ | ----------- | ---------- | ---------- |
| 100     | 381.2     | 47.7      | 311,296      | 10.1        | 51.5       | 11,872,720 |
| 1,000   | 6,689.1   | 111.3     | 1,052,672    | 30.6        | 153.9      | 21,166,816 |
| 5,000   | 104,864.5 | 335.9     | 4,415,488    | 102.4       | 468.3      | 43,857,896 |

The 5,000-study create took about 105 seconds and stays out of CI.

Checkpoint of a one-row WAL database: PASSIVE busy=0 log=3 checkpointed=3, FULL busy=0 log=3 checkpointed=3, RESTART busy=0 log=3 checkpointed=3, TRUNCATE busy=0 log=0 checkpointed=0. The row stayed readable. Heap above is the process heap after that size, not a limit.

Run the sizes with:

```bash
node --experimental-strip-types scripts/m010-benchmark.ts
```
