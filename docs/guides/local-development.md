# Local development

Requirements: Node.js 24 or newer and pnpm 12.18.0.

```bash
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm secrets:check
pnpm build
```

The command center listens on `127.0.0.1` only:

```powershell
$env:TRIALRELAY_DEMO="local"
pnpm command-center
```

Any other value of `TRIALRELAY_DEMO`, including an empty value, refuses to start. The data file defaults to `.data/synthetic-demo.json`. A symlink or a different file name is rejected. Do not point it at an unrelated database.

A local measurement of 40 concurrent portfolio reads is `node --experimental-strip-types scripts/demo-measure.ts`. Those numbers are not production capacity.
