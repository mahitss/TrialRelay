# Forge resolver live identity

Date: 2026-12-08.

## Result

NOT TESTED. `forge login` failed before any app existed, so no resolver was invoked.

The failure was:

```text
Error: Prompts can not be meaningfully rendered in non-TTY environments
```

Exit code 1. `forge whoami` had already exited 1 with `Error: Not logged in.`

## What this file does not claim

- A real principal was not observed.
- A real installation id was not observed.
- Client-supplied identity fields were not tested against a live resolver.
- A scheduled invocation was not observed.
- Fixture preconditions in `diagnostic-authorization.ts` are not human authentication and are not Forge authorization.

The local fixture remains the M002.1 unit test. It is unchanged by this blocked attempt.

## Next observation, after login

A future diagnostic may report only whether a principal was present, whether an installation id was present, and that payload account and tenant fields were ignored. It must not print raw context, tokens, or the full account record.
