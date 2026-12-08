# Readiness invariants

Status: M002.3. Enforced by `evaluateReadiness`, `evidenceSatisfiesObligation`, and `decideActivation` unless a row says specified only.

| Invariant                                                                  | Enforcement                                                            |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| An empty plan is not ready.                                                | `no_requirements`.                                                     |
| A mandatory `unknown` or `unsatisfied` state blocks.                       | Blocker reasons `unknown` and `unsatisfied`.                           |
| A mandatory `waived` state blocks until a trusted waiver record exists.    | `waiver_unverified`. No waiver record is accepted on the input.        |
| An unrecognized state string blocks, including on an optional requirement. | `unrecognized_state`. The word `submitted` is not an obligation state. |
| The same plan yields the same blockers. Blockers are sorted.               | Deterministic output.                                                  |
| Submitted evidence does not satisfy an obligation.                         | `evidenceSatisfiesObligation` is false unless the state is `accepted`. |
| Readiness does not activate a site.                                        | `decideActivation` is a separate function.                             |
| An `ai` or `system` actor is not authorized to activate.                   | `non_human_actor`.                                                     |
| `decideActivation` does not authenticate the actor it is given.            | Specified. The Forge resolver is not live.                             |
| A client actor field cannot waive an obligation.                           | Readiness does not read an actor field.                                |
| Activation still requires readiness `ready` for the `activate` decision.   | Existing policy.                                                       |

## Edge cases

Optional `unknown` does not block. Optional `waived` does not block, because the requirement was not mandatory. A plan whose only blocker is an optional unrecognized state is not ready. Two calls to `evaluateReadiness` with the same assessments and different order return the same report.

These rules do not read a database and do not observe a Forge principal.
