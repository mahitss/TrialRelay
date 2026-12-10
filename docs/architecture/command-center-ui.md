# Command center interface

Status: local synthetic demo. Static HTML, CSS, and JavaScript served by the Node process in `apps/command-center`. No React, Vite, or Next.js dependency was added.

Screens: portfolio, study, site operations, evidence, readiness, activation, and activity. Counts on the portfolio come from `describePortfolio`. Task labels are evidence states (`absent`, `submitted`, `accepted`, `rejected`), not a stored task status.

The page shows `LOCAL SYNTHETIC DEMO — NOT AUTHENTICATED`. The selector calls `POST /api/demo/session`. It does not send `X-Demo-Fixture` and it does not store the session id or CSRF token in local storage. After reset, the page opens a new operator session. Site actions use the site id from `/api/session`. Activation asks for confirmation and states that the decision is operational coordination.

Keyboard access uses native buttons, selects, labels, and a dialog. Automated axe was not added because it would be a new dependency and needs a browser harness. Manual checks still required: tab order across the sidebar and header, dialog focus, and contrast of the status pills on the warm background. Desktop and a tablet-width layout are covered by the CSS grid change at 800px.

Empty, loading, and error text are rendered in the main region. A permission failure stays on the page as an error message.
