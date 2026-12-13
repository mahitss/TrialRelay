# M010.3 process measurements

Windows x64, Node v24.11.0, one local run of `tests/integration/m010-3-reader-writer-contention.test.ts`. Each number is the wall time of one round, including process start and the barrier. Ten rounds ran and all ten reached the ready files. No round was a timeout. p99 is not reported. Memory was not sampled. This is not a capacity result.

Each copy is switched to WAL and checkpointed before the children open it. A reader left on a delete-mode backup blocked a writer that was changing the journal mode. The times below are from the run after that change.

| Scenario                         | Rounds | Workers                              | Min ms | p50 ms | Max ms | Business result each round          |
| -------------------------------- | -----: | ------------------------------------ | -----: | -----: | -----: | ----------------------------------- |
| Eight readers, one writer        |     10 | 8 readers, 1 writer, 1 fresh reader  |   2639 |   2978 |   3956 | 1 applied                           |
| Four readers, four writers       |     10 | 4 readers, 4 writers, 1 fresh reader |   2083 |   2344 |   6320 | 4 applied                           |
| Eight readers, two writers       |     10 | 8 readers, 2 writers, 1 fresh reader |   2220 |   2389 |   3572 | 2 applied                           |
| Long-lived reader, eight writers |     10 | 1 reader, 8 writers, 1 fresh reader  |   2803 |   3019 |   3628 | 1 applied, 6 conflict, 1 denied     |
| Eight rejects of one version     |     10 | 1 reader, 8 writers, 1 fresh reader  |   2771 |   3192 |   5456 | 1 applied, 7 conflict               |
| Eight accepts of one version     |     10 | 2 readers, 8 writers, 1 fresh reader |   2820 |   3279 |   6908 | 1 applied, 6 conflict, 1 denied     |
| Eight activations                |     10 | 1 reader, 8 writers, 1 fresh reader  |   3156 |   3946 |   5608 | 1 applied, 6 conflict, 1 denied     |
| Eight identical creates          |     10 | 8 writers, 1 fresh reader            |   2058 |   2298 |   2991 | 1 applied, 7 duplicate              |
| Two tenants, one key             |     10 | 2 writers, 1 fresh reader            |    994 |   1214 |   1327 | 2 applied                           |
| Uncommitted insert               |     10 | 1 holder, 1 reader                   |    884 |   1050 |   5556 | reader saw 1 study; rollback left 1 |

p50 is the mean of the 5th and 6th sorted samples. Busy, timeout, and unknown outcomes in these rounds: 0. The final database in each round passed snapshot validation.
