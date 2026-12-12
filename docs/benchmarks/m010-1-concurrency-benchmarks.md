# M010.1 concurrency measurements

Not a capacity claim. Percentiles are not reported because each scenario below is one Windows run, not a sample set.

| Scenario                              | Observed                                                                                                                                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two backup processes, one destination | About 0.5 s in the test, one promoted and one `operation_busy`                                                                                                                                                                            |
| Eight processes, one study code       | Two different Windows observations exist. An earlier run of this scenario was about 3.3 s. The later run that also included the same-key and clash waves was about 5.2 s. They are not the same measurement, and neither is a percentile. |
| Busy timeout                          | Configured 200 ms. The waiting `BEGIN IMMEDIATE` threw `database is locked` after at least 150 ms                                                                                                                                         |
| Migration exit and reopen             | Under 1 s in the migration test                                                                                                                                                                                                           |

The M010 size table remains in `m010-sqlite-operational-benchmarks.md`. Lock acquisition is the exclusive file create. It was not timed separately from the backup call.
