# Forge app

This directory reserves the location of the future Atlassian Forge app.

M001 does not register an app and does not add a Forge SDK dependency.

- The Forge CLI was not installed on the implementation machine (`forge` was not on `PATH`).
- `app.id` is assigned by `forge create` or `forge register`. No placeholder id is stored here.
- `manifest.template.yml` is a comment-only feasibility note. It is not a deployable manifest.
- No Jira, Confluence, or Compass module is declared. The host product has not been selected.

M002.1 added `src/diagnostic-authorization.ts`. It checks synthetic fixture preconditions. It does not authenticate a person, authorize a Forge request, or apply a business effect. It imports `@trialrelay/domain` and does not import `@forge/*`. Live Forge validation is not established.

`manifest.template.yml` is still not a deployable manifest. No app id was created. `forge register` and `forge login` require an interactive Atlassian session, which is not available in this environment.

Do not deploy from this directory.
