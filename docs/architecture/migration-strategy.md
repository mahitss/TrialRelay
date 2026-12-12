# Migration and cutover

Status: Strategy only. No command copies a demo file onto another store.

`assessMigrationSource` checks the operational-state validator and the local audit chain. A failure returns reasons and writes nothing. A success does not authorize a cutover. The local chain can be recomputed by anyone who rewrites the file.

A future cutover, which M006 does not perform, would need:

1. Validate the source with `assessMigrationSource`.
2. Reject unknown schema versions.
3. Check tenant, study, site, amendment, task, and evidence relationships.
4. Preserve entity versions.
5. Decide whether idempotency rows are copied or expired. Copying them preserves retry safety. Dropping them allows a retry to apply twice.
6. Write the destination in one transaction per tenant batch, or stop if the target cannot do that.
7. Read the destination back and compare counts and versions.
8. If the write outcome is unknown, reconcile with idempotency keys before sending another mutation.
9. Keep the source until the destination check passes.
10. Record the operator as a trusted human. A demo fixture cannot authorize a cutover.
11. Continue audit event ids. Do not present the new store as the same tamper-proof chain.

Rollback is "keep serving the source" until step 7 passes. There is no dual-write in this milestone.
