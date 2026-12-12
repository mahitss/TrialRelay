# Runtime compatibility

Checked 2026-12-12. Local facts come from this machine. Forge facts come from Atlassian documentation. Nothing was deployed.

## Local machine

| Fact                 | Value                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| Node.js              | 24.11.0 (`process.version`)                                                                               |
| SQLite engine        | 3.50.4, from `node:sqlite`                                                                                |
| SQLite API           | `node:sqlite` `DatabaseSync`. Node prints `ExperimentalWarning`.                                          |
| npm dependencies     | Workspace packages plus TypeScript 6.0.3, ESLint 10, Prettier 3, `@types/node` 24. No SQLite npm package. |
| Demo                 | `pnpm command-center` with `TRIALRELAY_DEMO=local`. Persistence is the JSON file, not SQLite.             |
| Persistence contract | `CommitDisposition`: `not_committed`, `committed`, `committed_follow_up_required`, `unknown`.             |

## Candidates

|                    | Forge functions                                                                                                                                                                                                                                                                                   | Node.js 24 server                                             | Self-hosted Node                                                              | Browser-only demo                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| Documented runtime | `nodejs22.x`, `nodejs24.x`, `nodejs26.x` (recommended). Source: [manifest](https://developer.atlassian.com/platform/forge/manifest-reference/), updated 2026-12-04, and [Node.js runtime](https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/), updated 2026-12-04. | This repo requires Node `>=24`.                               | Same binary, operator's machine.                                              | The static command center. No database in the browser. |
| Native modules     | Docs say built-in and third-party modules can be imported. Whether `node:sqlite` loads is **UNVERIFIED**. No Forge invocation was run.                                                                                                                                                            | `node:sqlite` loads here and warns that it is experimental.   | Same, if the operator uses Node 24.11.                                        | Not applicable.                                        |
| Filesystem         | Packaged files may be read. `/tmp` is 512 MB and is not guaranteed after the invocation. Tenant data must not be kept on disk between invocations. Source: [invocation limits](https://developer.atlassian.com/platform/forge/limits-invocation/) and the Node.js runtime page.                   | A normal server can keep a file.                              | The operator owns the disk.                                                   | None for operational records.                          |
| Process life       | A function invocation. Default 512 MB, max 1024 MB. User invocations stop at 25 seconds. Source: invocation limits, updated 2026-09-01.                                                                                                                                                           | A long-running process and open SQLite connections.           | Same.                                                                         | One page session.                                      |
| Identity           | Resolver context and browser `getContext` are not the same. See [identity propagation](identity-propagation.md). Sources checked 2026-12-12.                                                                                                                                                      | Not built. An OIDC issuer would have to be operator-supplied. | Not built.                                                                    | Demo session cookie. Not authentication.               |
| Cost               | Not unconditionally free. Allowances below. The old pricing URL returned 404. The current page is [Forge platform pricing](https://developer.atlassian.com/platform/forge/forge-platform-pricing/), updated 2026-11-17, checked 2026-12-12.                                                       | ₹0 on a machine you already have.                             | ₹0 on a machine you already have. Power, backup, and admin time are not zero. | ₹0.                                                    |
| Backup             | Forge hosted storage is backed up by Atlassian. A SQLite file on `/tmp` is not that store.                                                                                                                                                                                                        | Operator.                                                     | Operator.                                                                     | Reset replaces the demo JSON file.                     |

Forge-only cannot host the current SQLite file. The runtime rules forbid keeping tenant data on disk between invocations, and a durable file was not tested there.

## Forge pricing

The page previously cited, `platform/forge/platform-pricing/`, returned 404 on 2026-12-11 and again on 2026-12-12. The replacement is [Forge platform pricing](https://developer.atlassian.com/platform/forge/forge-platform-pricing/), last updated 17 November 2026, read on 2026-12-12. Usage inside the allowance is not charged. Usage past it is billed in USD, in arrears. This is not an unconditional free tier.

| Capability            | Monthly allowance            | Overage                                          |
| --------------------- | ---------------------------- | ------------------------------------------------ |
| Functions duration    | 200,000 GB-seconds           | $0.000025 per GB-second                          |
| KVS reads             | 0.1 GB                       | $0.055 per GB                                    |
| KVS writes            | 0.1 GB                       | $1.090 per GB                                    |
| Log writes            | 1 GB                         | $1.005 per GB                                    |
| SQL compute           | 1 hour                       | $0.143 per hour                                  |
| SQL requests          | 100,000                      | $1.929 per 1,000,000                             |
| SQL stored            | 730 GB-hours                 | $0.00076850 per GB-hour                          |
| Object store requests | 5,000                        | $0.001353 per 1,000                              |
| LLM tokens            | 0                            | Model credit price. No free allowance.           |
| Containers            | 0 vCPU-hours and 0 GiB-hours | $0.07177 per vCPU-hour and $0.00786 per GiB-hour |

Empty KVS reads count as 1 KB. The [cost guide](https://developer.atlassian.com/platform/forge/optimise-forge-costs/), updated 2026-10-29, says UI modules, Jira expressions, and Forge Remote are not in that bill. Pricing is not supported for Atlassian Government Cloud or Isolated Cloud, per the pricing page. No app was billed because no app is deployed.
