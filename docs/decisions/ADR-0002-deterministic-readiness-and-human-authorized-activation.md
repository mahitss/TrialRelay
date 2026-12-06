# ADR-0002: Deterministic readiness and human-authorized activation

- Status: Accepted for M001 implementation. Pending Principal Architect review of the milestone.
- Date: 2026-12-06

## Context

Site activation is easy to confuse with a workflow status. A missing answer, an AI summary, or a failed lookup must not look like permission to activate. Evidence must not become accepted in the same action that submits it.

## Decision

Readiness and activation are separate, deterministic policies in `@trialrelay/domain`.

Readiness:

- The only outcomes are `ready` and `not_ready`.
- An empty plan is `not_ready`.
- A mandatory requirement in state `unknown` or `unsatisfied` blocks.
- Any state string outside `satisfied`, `unsatisfied`, `waived`, and `unknown` blocks, including on an optional requirement.
- Explicit `unknown` on an optional requirement does not block.
- `waived` does not block. Recording a waiver is a human action that a later API must authorize. The pure function does not check that authorization.
- Blocker order is sorted so the same plan always produces the same report.

Activation:

- Only actor `human` can be authorized.
- `activate` is authorized only when readiness is `ready`.
- `decline` is authorized for a human in either readiness state and does not mean the site is activated.
- Actors `ai` and `system`, and any unrecognized actor, decision, or readiness value, are denied.

Evidence:

- Legal transitions are `absent → submitted`, `submitted → accepted`, `submitted → rejected`, and `rejected → submitted`.
- `accept` from `absent` or `rejected` is an invalid transition.

The policies return structured failures. They do not consult a model, a clock, or a network.

## Alternatives considered

| Alternative                                         | Why it was not selected                                                                                                                                                                              |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A numeric readiness score                           | Scores hide which mandatory item is unknown and invite threshold tuning. The product needs a yes or no with reasons.                                                                                 |
| Fail open when a mandatory state is unknown         | That treats missing information as permission to proceed.                                                                                                                                            |
| One operation that submits and accepts evidence     | It removes the reviewer from the path.                                                                                                                                                               |
| Allow AI to activate when a human configured a rule | The product rule is that a human authorizes the activation decision. Unattended activation is out of scope.                                                                                          |
| Throw on every invalid activation input             | Callers can forget to catch. Denial is the fail-closed result for activation. Evidence and identifiers still return a `Result` error rather than a partial write, because there is nothing to write. |

## Consequences

- Future resolvers must call these functions instead of setting status fields directly.
- Actor kind has to be derived server-side. The policy module cannot see the Atlassian principal.
- Waiver, idempotency, and audit storage are still required before the policies are safe in a multi-user deployment. They are not part of this decision's implementation.

## Unverified assumptions

- A human principal can be distinguished reliably from an app or automation principal in the future Forge host. The exact Forge API for that check has not been implemented or verified in this repository.
- "System" is a wide enough bucket for rules engines, scheduled triggers, and app backends. A later design may need a narrower split, and it must remain unable to activate.
- Optional explicit `unknown` is safe to ignore. If product review decides that optional unknown should also block, the function and its tests change together.
