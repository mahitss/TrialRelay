# Evidence lifecycle

Status: M002.3. The enforced machine is the one in `applyEvidenceOperation`. A longer lifecycle is specified and not implemented.

## Enforced transitions

| From        | Operation | To          |
| ----------- | --------- | ----------- |
| `absent`    | `submit`  | `submitted` |
| `submitted` | `accept`  | `accepted`  |
| `submitted` | `reject`  | `rejected`  |
| `rejected`  | `submit`  | `submitted` |

`accept` from `absent` or `rejected` is `invalid_transition`. `accepted` has no outbound transition. A second `submit` while `submitted` is invalid.

`evidenceSatisfiesObligation` is true only for `accepted`. `submitted` does not satisfy an obligation.

## Specified, not implemented

The product language `draft → submitted → under_review → accepted / rejected` is the intended workflow once a reviewer identity exists. `draft` and `under_review` are not states in the code. Adding them now would invent a review step with no reviewer. Resubmission after rejection is already `rejected → submitted`.

## What a later record must hold

When storage exists, an evidence item needs: tenant id, site task id, state, content reference (not the clinical file in this repository), and a version number. A review transition needs the server-derived reviewer account id, the operation, a reason code, and a timestamp. Those fields are not in the pure function.

## Integrity

No hash is computed. No signature is stored. Calling the transition function twice from `submitted` with `accept` returns `accepted` both times, because the function does not see another reviewer's write. That is not concurrency control. An application append-only audit list is not a tamper-proof log.

## Duplicates

The state machine rejects `submit` from `submitted`. It does not store an idempotency key. A retried `accept` is not detected.
