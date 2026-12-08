# M003.2 — Integrity guard

Status: Merged as pull request #13, commit `2cb1ec2b8c470c7a8f22b8a849d3890dce67e8ad`. Not deployed. Not verified on Forge.

Base: `main` at `43a48a7a092b4ebf401e96d7bc920170712515be` (M003.1, pull request #12).

## What earlier milestones did not do

M003.1 checked that a JSON file had schema version 1 and that the top-level collections were arrays. It did not validate each record, relationship, or sequence. Request objects were trusted as TypeScript shapes. Idempotency rows were written from more than one helper.

## What this milestone adds

- `validateOperationalState` rebuilds operational state and fails closed with a stable issue code, collection, record id, path, and short message.
- Public commands parse their fields before `transact`. A bad request does not change stored state.
- `mutate` is the only writer of an idempotency record, and it writes that record only for an `applied` result in the same transaction as the audit event.
- Schema version 1 remains the only supported format. The migration function is present and unpopulated. A failed migration does not replace the original file.

Activation records now include `createdAt` from the injected clock. An M003.1 file without that field fails validation instead of being coerced.

## Still unverified

No Forge app, login, storage, or resolver was used. The adapter is still single-process and does not claim fsync.
