# SQLite concurrency

Checked on Windows with two OS processes, each opening the same file.

| Experiment                                                | Result                                                                                                |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Two accepts of evidence at the same version               | One `applied`, one `conflict`. Stored version increased by 1.                                         |
| Two activations at the same site version                  | One `applied`, one `conflict`. One activation row. Readiness runs inside the application transaction. |
| Two site registrations with the same code                 | One `applied`, one `denied`.                                                                          |
| Two creates with the same idempotency key and payload     | One `applied`, one `duplicate`. A later different payload is `conflict` and `hasValue` is false.      |
| Second connection while the first holds `BEGIN IMMEDIATE` | The second `BEGIN IMMEDIATE` fails after `busy_timeout` of 100 ms.                                    |

A process-local queue only stops two calls on the same connection from nesting transactions. It does not decide the cross-process results above. Direct SQL on a second connection cannot attach Tenant B to Tenant A's study, or mix a site and an amendment from different studies. Those inserts fail the composite foreign keys.
