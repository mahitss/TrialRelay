# Threat model

Status: M001 baseline, with later local controls noted below. This is an engineering threat model. Do not read this file as a certification or a penetration test. The table later in this file records the M001 exposure. M003 and M004 added local controls; they do not retire the Forge gaps.

## M004 local command center

M005 stores the chosen catalog entry in a server-side session. The browser no longer sends `X-Demo-Fixture`. Mutations require the loopback `Origin` and a CSRF token. Unknown fixture names are rejected. The process starts only when `TRIALRELAY_DEMO=local` and the command center mode is the local synthetic demo. See [m005-runtime-boundary.md](m005-runtime-boundary.md).

M006 does not select a production store. Installation partitioning is not the product tenant. The demo provider cannot be constructed outside demo mode. See [tenant-authorization-matrix.md](tenant-authorization-matrix.md).

Tested on the local HTTP boundary: another tenant's study id is not returned, a site fixture cannot read the other site, an AI fixture cannot accept evidence, a system fixture and a contributor cannot activate, a reused idempotency key with a different payload or an unauthorized fixture is rejected, a stale version conflicts, and activation is refused while readiness is `not_ready`. Reset deletes only the configured synthetic file.

Not claimed: Forge authentication, production identity, multi-process locking, or a tamper-proof audit ledger. `decideActivation` still trusts the actor kind supplied by the trusted context. The demo catalog is that context for local development only.

Method: identify the abuse, the M001 exposure, and the required control. Assets are operational records (plans, evidence status, readiness, activation rulings, history) and credentials. Participant data is not an asset of this system because it is forbidden.

## Cross-tenant access

Abuse: a user in tenant A reads or updates tenant B's study, evidence, or activation state.

M001 exposure: no stored records. `assertSameTenant` rejects unequal or invalid tenant ids when a caller uses it.

Required control: every future query and mutation carries the tenant taken from the trusted installation context. Forge's documented installation partition stops one site installation from reading another installation's hosted storage. It does not, by itself, separate two sponsors who share one Atlassian site. The product tenant id is still mandatory. This dual boundary is an assumption about how we will use the platform; the Forge partition behavior cited here is from the Key-Value Store documentation read on 2026-12-06, and it has not been re-checked with a live app.

## Unauthorized activation

Abuse: a site is marked activated by someone who is not the activation authority, by a forged request, or by the software itself.

M001 exposure: `decideActivation` returns `human_activation` only for actor `human`, decision `activate`, and readiness `ready`. It returns `non_human_actor` for `ai` and `system`. It denies unrecognized input.

Gap: the function believes the actor kind it receives. There is no resolver, no Atlassian principal check, and no session. A unit test that passes `actor: "human"` is proving the policy, not an identity boundary. That actor value cannot clear a mandatory waiver. `evaluateReadiness` blocks mandatory `waived` with `waiver_unverified` and ignores extra client fields.

Required control: the future resolver derives the principal with Forge APIs, maps that principal to a role on the server, and ignores any actor field in the client payload. Activation is a distinct operation from readiness evaluation.

## Evidence tampering

Abuse: evidence is accepted without submission, rewritten after acceptance, or marked satisfied by the same request that uploads it.

M001 exposure: `applyEvidenceOperation` allows `accept` only from `submitted`. `accepted` has no outbound transition in this foundation. Submission and acceptance cannot be one transition.

Gap: there is no stored record, no hash of the evidence body, and no reviewer identity. A later writer could bypass the function if a resolver updates storage directly. Reviewers have to be required to call the transition function, and the store has to reject illegal status jumps. That store rule is not built. Whether Forge storage can enforce it has not been verified.

## Replayed operations

Abuse: a retried request activates a site twice, accepts evidence twice, or applies a second amendment action after the first attempt timed out.

M001 exposure: pure functions are idempotent only in the trivial sense that they have no side effects. They do not detect replays.

M003 stored a tenant-scoped key and could return the previous entity before the current caller was authorized.

M003.1 control, local only: the service authorizes first. The key then has to match the tenant, actor, command, and canonical request fingerprint. A different command or payload returns `idempotency_key_reused` and no entity. A different tenant has a separate key namespace. A thrown error, including an audit failure or a failed JSON write, leaves no new idempotency record. This has not been verified on Forge.

M003.2 adds a second check: a file is not loaded unless every record, relationship, and sequence passes the state validator, and a command body is not executed unless its fields match the request grammar. M003.1 did not deeply validate nested records.

M003.3 adds a local audit hash chain and refuses to replace a JSON file until the temporary copy validates. A failed write does not return a successful command. The chain does not protect a file that is replaced wholesale.

M003.4 keeps the previous file until the installed destination has been validated and marked. A valid chain does not choose which copy is authoritative. There is still no `fsync`.

M003.5 blocks startup when a commit marker is malformed, mismatched, or orphaned, and it does not treat a failed directory listing as an empty set of candidates. Backup restoration uses the same commit point as an ordinary save.

M003.6 does not delete an invalid or unreadable recovery candidate merely because the commit marker matches the destination. Any temporary file blocks backup restoration. There is still no `fsync`.

M003.7 applies that same rule when no marker is present. A holding file is deleted only when a versioned marker records its digest. A local digest can still be rewritten by someone who can rewrite the file.

## External API failures

Abuse: a failed or partial call to Jira, Forge storage, or a future sponsor system is treated as success, or a retry duplicates the business effect.

M001 exposure: no external calls.

Required control: transport failures and unknown results leave readiness and activation unchanged and surface an error to the caller. Errors are not swallowed. Timeouts and retry counts remain undecided until an integration exists.

## Secret exposure

Abuse: a Forge token, Atlassian API token, or private key is committed, logged, or granted to CI.

M001 exposure: CI permissions are `contents: read`. The workflow does not receive secrets and does not deploy. `scripts/check-secrets.mjs` scans the worktree for a small set of high-confidence token patterns. That scan is not a complete secret-detection product.

Required control: credentials stay in Forge encrypted variables or the host's secret store when they are eventually required. They are not committed. The scanner's pattern list must grow if new credential types are introduced. GitHub Actions are pinned to commit SHAs for the three actions this workflow uses; that pin was taken from tag listings on 2026-12-06 and has not been re-checked against a signed provenance service.

## Prompt injection

Abuse: text inside evidence, a protocol title, or a requirement label instructs an AI feature to mark a requirement satisfied or to activate a site.

M001 exposure: no model is called. Requirement keys already reject spaces and prose so a key cannot carry an instruction sentence. That is a grammar limit, not an AI defense.

Required control: model input from users and documents is treated as data. The application does not parse model output into `satisfied`, `accepted`, or an activation ruling. A human records those states through the authorized operations. This control is a product rule until an AI feature exists.

## Sensitive data leakage

Abuse: participant identifiers, contact details, or clinical notes are stored in ids, requirement keys, logs, tickets, or error messages.

M001 exposure: the domain grammar accepts only token-shaped ids and requirement codes. Tests use synthetic tokens. Error strings for tenant mismatch do not echo the id values. Identifier validation errors do echo the expected prefix, which is not customer data.

Required control: schemas and code review reject fields whose purpose is to hold participant-identifiable information. Logs avoid raw payloads. Support bundles use synthetic reproductions. This repository does not claim a privacy regulation compliance program.

## M002.3 additions

These rows are Forge-independent. None of them was executed on a live app. "Required mitigation" is not a claim that the mitigation exists, except where the code column says so.

| Threat                          | Scenario                                                 | Impact                                   | Mitigation that exists                                                                   | Still missing                                                                   | How to verify later                               |
| ------------------------------- | -------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------- |
| Cross-site leakage              | Site A's evidence is read as site B's inside one tenant. | Wrong site looks ready.                  | Site ids exist. No site check.                                                           | Server-side site match on every read.                                           | Two site ids, one tenant, expect denial. Not run. |
| Client-controlled authorization | Payload actor or tenant is copied into the policy call.  | Forged activation or tenant.             | Readiness ignores actor. `decideActivation` still trusts the actor argument it receives. | Resolver must not pass payload identity.                                        | Live resolver test. Not run.                      |
| Duplicate submission            | `submit` is repeated from `submitted`.                   | A second submission looks new.           | `invalid_transition`.                                                                    | Idempotency key for the command.                                                | Store test. Not run.                              |
| Concurrent review               | Two callers accept the same `submitted` item.            | Both receive `accepted`.                 | None. The pure function has no lock. A unit test records that both calls succeed.        | Compare-and-set in a store.                                                     | Two overlapping writes. Not run.                  |
| Missing obligations             | A plan with no requirements is treated as ready.         | Activation without work.                 | Empty plan is `not_ready`.                                                               | Generation of tasks from a real plan.                                           | Already unit-tested for the empty list.           |
| Privilege escalation            | A contributor accept path is reused for activation.      | One role performs another role's action. | Separate functions. No roles are stored.                                                 | Server role check per operation.                                                | Not run.                                          |
| Audit rewrite                   | A later write changes history.                           | Review trail is false.                   | No audit store.                                                                          | Append-only application rule plus a tested store constraint. Not cryptographic. | Not run.                                          |

## Out of scope for this threat model

- Atlassian platform vulnerabilities and the security of Forge's multi-tenant infrastructure.
- Endpoint security on investigator workstations.
- Legal review of clinical-trial obligations.
