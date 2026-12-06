# Forge app

This directory reserves the location of the future Atlassian Forge app.

M001 does not register an app and does not add a Forge SDK dependency.

- The Forge CLI was not installed on the implementation machine (`forge` was not on `PATH`).
- `app.id` is assigned by `forge create` or `forge register`. No placeholder id is stored here.
- `manifest.template.yml` is a comment-only feasibility note. It is not a deployable manifest.
- No Jira, Confluence, or Compass module is declared. The host product has not been selected.

Do not run a deployment from this directory. Deployment and secrets are out of scope for M001.
