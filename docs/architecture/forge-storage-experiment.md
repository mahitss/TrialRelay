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

## Local idempotency fixture

`diagnoseInvocation` treats an operation id that is already in the caller-supplied set as `duplicate_operation` and sets `effectApplied` to false. That is an in-memory check. Label: VERIFIED as a unit test. It is not Forge idempotency. Label for the platform feature: NOT TESTED.

## Why no engine was selected

A production storage choice requires a development installation and a concurrent-update run. Those steps are BLOCKED on `forge login` and `forge register`. ADR-0004 stays deferred.

## Cost

No storage request was sent. Expected consumption of the unrun experiment was not incurred. ₹0.
