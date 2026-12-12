# Persistence contract

Status: Contract for adapters. The local adapters implement the in-process form. No production adapter is conformant.

## What the application may assume

`OperationalDatabase.transact` runs a unit of work. If it returns, the business result and the audit event from that unit were accepted together by the adapter. If it throws `PersistenceCommittedError`, the new bytes are authoritative and cleanup failed (`committed_follow_up_required`). Other persistence errors mean `not_committed` when the adapter restored the previous snapshot. Any other throw is `unknown` until a retry resolves it.

`CommitDisposition` names those four outcomes. The service does not return the disposition on the happy path. The caller classifies thrown errors. An HTTP timeout is not evidence of `not_committed`.

## Idempotency

The key is scoped by tenant, actor, command name, and a canonical fingerprint. Array order is part of the fingerprint. A matching replay returns `duplicate` only after authorization. A mismatch returns `conflict` and no entity. A denied command does not keep a key. Keys are retained for the life of the local file. A production expiry policy is not defined and must not be invented as if it already exists.

## Versions

Study, site, protocol, amendment, plan, task, and evidence records have a numeric version. Evidence review and activation compare an expected version. Two commands with the same expected version must not both apply. The local queue makes the second command observe the first commit. That is not a storage-level compare-and-set on another machine.

## What this contract does not add

No new database methods were added for speculative SQL or KVS calls. The conformance suite runs the existing service against memory and JSON only.
