# Synthetic demo

The demo tenant is `tnt_demotenant01`. The seed creates study `aurora-01`, sites `site-north` and `site-south`, protocol `protocol-v1`, and amendment `amendment-a`.

The approved plan has mandatory obligations `training`, `documents`, and `pharmacy`, plus optional `equipment` and `newsletter`. North starts with training accepted, documents awaiting review, and pharmacy rejected. South has tasks and no evidence. Both sites are not ready. Optional work does not block readiness.

The banner says the demo is not authenticated. The fixture control asks the server to rotate the synthetic session:

- `operator` reads the portfolio, study, and activity.
- `contributor_north` or `contributor_south` submits evidence.
- `reviewer_north` or `reviewer_south` accepts or rejects.
- `activator_north` or `activator_south` records activation.
- `hostile_ai` and `hostile_system` are attack fixtures. The server rejects their privileged actions.

Reset is the header button. It rewrites only the demo file configured by the server.

Start it with `TRIALRELAY_DEMO=local` and `pnpm command-center`. On PowerShell:

```powershell
$env:TRIALRELAY_DEMO="local"
pnpm command-center
```

This is not Forge authentication and not a clinical or regulatory authorization.
