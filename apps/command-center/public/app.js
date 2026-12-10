const main = document.querySelector("#main");
const fixture = document.querySelector("#fixture");
const context = document.querySelector("#context");
const confirmDialog = document.querySelector("#confirm");
const confirmText = document.querySelector("#confirm-text");

let session = null;
let csrfToken = "";
let currentView = "portfolio";
let keySequence = 0;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[char] ?? char;
  });
}

function idempotencyKey() {
  keySequence += 1;
  return `idem_ui_${Date.now().toString(36)}_${keySequence.toString(36).padStart(2, "0")}`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
    headers: {
      "content-type": "application/json",
      "x-csrf-token": csrfToken,
      ...(options.headers ?? {}),
    },
  });
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error?.message ?? "Request failed");
    error.code = body.error?.code ?? "validation_failed";
    if (error.code === "session_expired" || error.code === "session_invalid") {
      csrfToken = "";
    }
    throw error;
  }
  return body;
}

async function switchFixture(name) {
  const body = await api("/api/demo/session", {
    method: "POST",
    body: JSON.stringify({ fixture: name }),
  });
  csrfToken = body.csrfToken;
  session = body;
  return body;
}

function setView(name) {
  currentView = name;
  document.querySelectorAll("nav button").forEach((button) => {
    if (button.dataset.view === name) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  });
}

function paint(title, html) {
  main.innerHTML = `<h1>${esc(title)}</h1>${html}`;
}

function status(value) {
  return `<span class="status ${esc(value)}">${esc(value)}</span>`;
}

function evidenceFor(task, evidence) {
  return evidence.find((item) => item.taskId === task.id) ?? null;
}

function derivedTaskLabel(item) {
  if (item === null) {
    return "absent";
  }
  return item.state;
}

async function showPortfolio() {
  setView("portfolio");
  main.textContent = "Loading portfolio.";
  const body = await api("/api/portfolio");
  const studies = body.value.studies ?? [];
  if (studies.length === 0) {
    paint(
      "Study portfolio",
      `<div class="card"><p>No synthetic studies are stored for this tenant.</p></div>`,
    );
    return;
  }
  const cards = studies
    .map((study) => {
      const sites = study.sites
        .map(
          (entry) =>
            `<li>${esc(entry.site.code)} ${status(entry.readiness)} <span>stored status ${esc(entry.site.status)}</span></li>`,
        )
        .join("");
      const activity = study.latestActivity
        ? `${esc(study.latestActivity.operation)} · ${esc(study.latestActivity.outcome)} · ${esc(study.latestActivity.timestamp)}`
        : "No activity yet.";
      return `<article class="card">
        <h2>${esc(study.study.code)}</h2>
        <p>Stored study status ${status(study.study.status)}. Tenant ${esc(study.study.tenantId)}. Counts below are derived from sites, tasks, and evidence.</p>
        <div class="kpis">
          <div class="card kpi"><span>Sites</span><strong>${esc(study.siteCount)}</strong></div>
          <div class="card kpi"><span>Amendments</span><strong>${esc(study.amendmentCount)}</strong></div>
          <div class="card kpi"><span>Outstanding tasks</span><strong>${esc(study.outstandingTasks)}</strong></div>
          <div class="card kpi"><span>Awaiting review</span><strong>${esc(study.awaitingReview)}</strong></div>
          <div class="card kpi"><span>Ready sites</span><strong>${esc(study.readySites)}</strong></div>
          <div class="card kpi"><span>Blocked sites</span><strong>${esc(study.blockedSites)}</strong></div>
        </div>
        <label>Site readiness filter
          <select class="site-filter">
            <option value="all">All</option>
            <option value="ready">Ready</option>
            <option value="not_ready">Blocked</option>
          </select>
        </label>
        <ul class="site-list">${sites}</ul>
        <p>Latest activity: ${activity}</p>
      </article>`;
    })
    .join("");
  paint("Study portfolio", cards);
  document.querySelectorAll(".site-filter").forEach((select, index) => {
    select.addEventListener("change", () => {
      const list = document.querySelectorAll(".site-list")[index];
      const study = studies[index];
      const visible = study.sites.filter(
        (entry) => select.value === "all" || entry.readiness === select.value,
      );
      list.innerHTML =
        visible
          .map((entry) => `<li>${esc(entry.site.code)} ${status(entry.readiness)}</li>`)
          .join("") || "<li>No sites match this filter.</li>";
    });
  });
}

async function showStudy() {
  setView("study");
  main.textContent = "Loading study.";
  const body = await api(`/api/study?studyId=${encodeURIComponent(session.studyId)}`);
  const value = body.value;
  const sites = value.sites
    .map((site) => `<li>${esc(site.code)} · stored ${esc(site.status)}</li>`)
    .join("");
  const protocols =
    value.protocols.map((item) => `<li>${esc(item.label)}</li>`).join("") || "<li>None</li>";
  const amendments = value.amendments
    .map((entry) => {
      const plan = entry.plan;
      const obligations = plan
        ? plan.obligations
            .map(
              (item) => `<li>${esc(item.code)} · ${item.mandatory ? "mandatory" : "optional"}</li>`,
            )
            .join("")
        : "<li>No plan</li>";
      return `<section class="card"><h2>${esc(entry.amendment.code)}</h2>
        <p>Protocol ${esc(entry.amendment.protocolId)} · plan ${esc(plan?.status ?? "absent")}</p>
        <ul>${obligations}</ul></section>`;
    })
    .join("");
  paint(
    "Study workspace",
    `<div class="card"><h2>${esc(value.study.code)}</h2>
      <p>Tenant ${esc(value.study.tenantId)}. Operational status ${status(value.study.status)}.</p>
      <h3>Sites</h3><ul>${sites}</ul>
      <h3>Protocol versions</h3><ul>${protocols}</ul></div>${amendments}`,
  );
}

async function loadSite() {
  if (session.siteId === null) {
    paint(
      "Site operations",
      `<div class="card"><p>This fixture is not bound to a site. Choose a site contributor, reviewer, or activation authority.</p></div>`,
    );
    return null;
  }
  return api(
    `/api/site?siteId=${encodeURIComponent(session.siteId)}&amendmentId=${encodeURIComponent(session.amendmentId)}`,
  );
}

async function showSite() {
  setView("site");
  main.textContent = "Loading site.";
  const body = await loadSite();
  if (body === null) {
    return;
  }
  const tasks = body.value.tasks.map((task) => ({
    task,
    evidence: evidenceFor(task, body.value.evidence),
  }));
  const render = (filter) => {
    const rows = tasks
      .filter((row) => filter === "all" || derivedTaskLabel(row.evidence) === filter)
      .map(
        (row) =>
          `<tr><td>${esc(row.task.obligationCode)}</td><td>${status(derivedTaskLabel(row.evidence))}</td><td>${esc(row.evidence?.rejectionReason ?? "")}</td></tr>`,
      )
      .join("");
    return rows || `<tr><td colspan="3">No tasks in this view.</td></tr>`;
  };
  const activation = body.value.activation
    ? `${esc(body.value.activation.decision)} · ${esc(body.value.activation.reasonCode)}`
    : "No activation decision.";
  paint(
    "Site operations",
    `<p>Task labels are the evidence state. The task record does not store a separate status.</p>
     <div class="card"><p>Site ${esc(body.value.site.code)} · stored ${status(body.value.site.status)}</p>
     <p>Previous activation: ${activation}</p>
     <label>Evidence view
       <select id="task-filter">
         <option value="all">All</option>
         <option value="absent">No evidence yet</option>
         <option value="submitted">Awaiting review</option>
         <option value="rejected">Rejected</option>
         <option value="accepted">Accepted</option>
       </select>
     </label>
     <table><thead><tr><th>Obligation</th><th>Evidence</th><th>Rejection reason</th></tr></thead>
     <tbody id="task-rows">${render("all")}</tbody></table></div>`,
  );
  document.querySelector("#task-filter").addEventListener("change", (event) => {
    document.querySelector("#task-rows").innerHTML = render(event.target.value);
  });
}

async function showEvidence() {
  setView("evidence");
  main.textContent = "Loading evidence.";
  const body = await loadSite();
  if (body === null) {
    return;
  }
  const rows = body.value.tasks
    .map((task) => {
      const item = evidenceFor(task, body.value.evidence);
      const state = derivedTaskLabel(item);
      const actions = [];
      if (state === "absent" || state === "rejected") {
        actions.push(
          `<button type="button" data-submit="${esc(task.id)}">Submit evidence</button>`,
        );
      }
      if (state === "submitted" && item) {
        actions.push(
          `<button type="button" data-accept="${esc(item.id)}" data-version="${esc(item.version)}">Accept</button>`,
        );
        actions.push(
          `<label>Rejection reason <input data-reason="${esc(item.id)}" value="incomplete" /></label>
           <button type="button" data-reject="${esc(item.id)}" data-version="${esc(item.version)}">Reject</button>`,
        );
      }
      return `<tr>
        <td>${esc(item?.id ?? "none")}</td>
        <td>${esc(task.obligationCode)}</td>
        <td>${status(state)}</td>
        <td>${esc(item?.reviewedBy ?? "")}</td>
        <td>${esc(item?.rejectionReason ?? "")}</td>
        <td>${actions.join(" ")}</td>
      </tr>`;
    })
    .join("");
  paint(
    "Evidence center",
    `<p>Submission and review are separate commands. Evidence here is synthetic metadata, not a document.</p>
     <table><thead><tr><th>Evidence</th><th>Task</th><th>State</th><th>Reviewer</th><th>Reason</th><th>Action</th></tr></thead>
     <tbody>${rows}</tbody></table>`,
  );
  main.querySelectorAll("[data-submit]").forEach((button) => {
    button.addEventListener("click", () =>
      runCommand(
        "/api/evidence/submit",
        { taskId: button.dataset.submit, idempotencyKey: idempotencyKey() },
        showEvidence,
      ),
    );
  });
  main.querySelectorAll("[data-accept]").forEach((button) => {
    button.addEventListener("click", () =>
      runCommand(
        "/api/evidence/accept",
        {
          evidenceId: button.dataset.accept,
          expectedVersion: Number(button.dataset.version),
          idempotencyKey: idempotencyKey(),
        },
        showEvidence,
      ),
    );
  });
  main.querySelectorAll("[data-reject]").forEach((button) => {
    button.addEventListener("click", () => {
      const reason = main.querySelector(`[data-reason="${button.dataset.reject}"]`).value;
      return runCommand(
        "/api/evidence/reject",
        {
          evidenceId: button.dataset.reject,
          expectedVersion: Number(button.dataset.version),
          reasonCode: reason,
          idempotencyKey: idempotencyKey(),
        },
        showEvidence,
      );
    });
  });
}

async function showReadiness() {
  setView("readiness");
  main.textContent = "Recomputing readiness.";
  if (session.siteId === null) {
    paint(
      "Readiness",
      `<div class="card"><p>Choose a site-bound fixture. Readiness is evaluated for that site only.</p></div>`,
    );
    return;
  }
  const body = await api("/api/readiness", {
    method: "POST",
    body: JSON.stringify({ siteId: session.siteId, amendmentId: session.amendmentId }),
  });
  const value = body.value;
  const blockers =
    value.blockers
      .map((item) => `<li>${esc(item.key ?? item.scope)} · ${esc(item.reason)}</li>`)
      .join("") || "<li>No mandatory blockers.</li>";
  const optional =
    value.optionalOutstanding
      .map((item) => `<li>${esc(item.key)} · ${esc(item.state)}</li>`)
      .join("") || "<li>No optional items outstanding.</li>";
  paint(
    "Readiness",
    `<p>This result is recomputed from obligations and accepted evidence. A submitted item does not satisfy a requirement.</p>
     <div class="card">
       <p>Decision ${status(value.outcome)}. Evaluated ${esc(value.evaluatedAt)}.</p>
       <p>Evidence awaiting review: ${esc(value.awaitingReview)}</p>
       <h2>Mandatory blockers</h2><ul>${blockers}</ul>
       <h2>Optional outstanding</h2><ul>${optional}</ul>
       <button type="button" id="recompute">Recompute</button>
     </div>`,
  );
  document.querySelector("#recompute").addEventListener("click", () => {
    showReadiness().catch(showError);
  });
}

async function showActivation() {
  setView("activation");
  main.textContent = "Loading activation.";
  const body = await loadSite();
  if (body === null) {
    return;
  }
  const prior = body.value.activation
    ? `${esc(body.value.activation.decision)} by ${esc(body.value.activation.actorId)}`
    : "None";
  paint(
    "Activation",
    `<p>Operational coordination only. TrialRelay does not authorize clinical, ethics, or regulatory activity.</p>
     <div class="card">
       <p>Site ${esc(body.value.site.code)} · stored ${status(body.value.site.status)} · version ${esc(body.value.site.version)}</p>
       <p>Amendment ${esc(session.amendmentId)}</p>
       <p>Required permission: activation_authority, human actor, current readiness.</p>
       <p>Previous decision: ${prior}</p>
       <button type="button" id="activate">Record activation decision</button>
     </div>`,
  );
  document.querySelector("#activate").addEventListener("click", async () => {
    const confirmed = await ask(
      `Activate ${body.value.site.code} for this amendment if the application still finds it ready?`,
    );
    if (!confirmed) {
      return;
    }
    await runCommand(
      "/api/activation",
      {
        siteId: body.value.site.id,
        amendmentId: session.amendmentId,
        expectedSiteVersion: body.value.site.version,
        reasonCode: "site-ready",
        idempotencyKey: idempotencyKey(),
      },
      showActivation,
    );
  });
}

async function showAudit() {
  setView("audit");
  main.textContent = "Loading activity.";
  const body = await api("/api/audit");
  const events = body.value ?? [];
  const items = events
    .map(
      (event) =>
        `<li><time>${esc(event.timestamp)}</time> ${esc(event.operation)} · ${esc(event.outcome)} · ${esc(event.reasonCode)} · actor ${esc(event.actorId)}</li>`,
    )
    .join("");
  paint(
    "Activity",
    `<p>Application history for this tenant. The local SHA-256 chain is not a tamper-proof ledger and is not a compliance record.</p>
     <ol>${items || "<li>No events.</li>"}</ol>`,
  );
}

const views = {
  portfolio: showPortfolio,
  study: showStudy,
  site: showSite,
  evidence: showEvidence,
  readiness: showReadiness,
  activation: showActivation,
  audit: showAudit,
};

async function runCommand(path, payload, redraw) {
  try {
    await api(path, { method: "POST", body: JSON.stringify(payload) });
    await redraw();
  } catch (error) {
    showError(error);
  }
}

function showError(error) {
  const banner = document.createElement("p");
  banner.className = "error";
  banner.textContent = error.message;
  main.prepend(banner);
}

function ask(text) {
  confirmText.textContent = text;
  confirmDialog.showModal();
  return new Promise((resolve) => {
    confirmDialog.addEventListener(
      "close",
      () => {
        resolve(confirmDialog.returnValue === "confirm");
      },
      { once: true },
    );
  });
}

document.querySelectorAll("nav button").forEach((button) => {
  button.addEventListener("click", () => {
    views[button.dataset.view]().catch(showError);
  });
});

fixture.addEventListener("change", () => {
  switchFixture(fixture.value)
    .then(() => refresh())
    .catch(showError);
});

document.querySelector("#reset").addEventListener("click", async () => {
  await api("/api/demo/reset", { method: "POST", body: "{}" });
  csrfToken = "";
  await switchFixture("operator");
  fixture.value = "operator";
  await refresh();
});

async function refresh() {
  session = await api("/api/session");
  csrfToken = session.csrfToken;
  context.textContent = `${session.banner} Demonstration actor ${session.fixture} (${session.actorType}). Study ${session.studyId}. Site ${session.siteId ?? "none"}. Amendment ${session.amendmentId}. Session idle expiry ${session.idleExpiresAt}.`;
  await views[currentView]();
}

session = await switchFixture("operator");
session.fixtures.forEach((name) => {
  const option = document.createElement("option");
  option.value = name;
  option.textContent = `${name} (synthetic)`;
  fixture.append(option);
});
await refresh();
