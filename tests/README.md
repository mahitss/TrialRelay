# Tests

`pnpm test` runs `tests/unit` and `tests/integration` with Node's test runner and type stripping.

Unit tests cover domain policy. Integration tests cover the operational service, the JSON adapter, recovery, and the local command center HTTP boundary in `tests/integration/m004-command-center.test.ts`.

The command center test uses a temporary demo file. It does not require Forge, credentials, or a paid service. UI behavior is also checked manually in a browser; there is no separate browser runner in CI.
