# Forge storage experiment

Date: 2026-12-07.

## Result

No KVS or SQL call was made. No app was installed. Storage behavior in this milestone is NOT TESTED.

M002's documentation comparison is unchanged and is not repeated as experimental evidence. In particular, this milestone does not claim:

- that a KVS transaction commits or rolls back,
- that concurrent updates are safe,
- that KVS provides compare-and-set,
- that an audit row is immutable or tamper-proof,
- that Forge SQL transactions exist.

## In-memory duplicate check

`diagnoseInvocation` returns `duplicate_operation` when the operation id is already in the caller-supplied set. Preconditions are then not satisfied. Label: VERIFIED as a unit test of an in-memory set. KVS idempotency is not established. No business effect is stored. Label for platform storage: NOT TESTED.

## Why no engine was selected

A production storage choice requires a development installation and a concurrent-update run. Those steps are BLOCKED on `forge login` and `forge register`. ADR-0004 stays deferred.

## Cost

No storage request was sent. Expected consumption of the unrun experiment was not incurred. ₹0.
