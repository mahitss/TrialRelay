import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  OperationalService,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  backupSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  sqliteRecoveryBlockers,
  validateSqliteDatabase,
  type SqliteFileCode,
} from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

export const tenantId = "tnt_m0103tenant1";

export interface Templates {
  readonly directory: string;
  readonly study: string;
  readonly submitted: string;
  readonly accepted: string;
  readonly activated: string;
  readonly studyId: string;
  readonly evidenceId: string;
  readonly submittedEvidenceVersion: number;
  readonly siteId: string;
  readonly siteVersion: number;
  readonly amendmentId: string;
}

export interface Corruption {
  readonly name: string;
  readonly code: SqliteFileCode;
  readonly apply: (file: string) => void;
}

export async function buildTemplates(directory: string): Promise<Templates> {
  const source = path.join(directory, "live.sqlite");
  const database = openSqliteDatabase(source);
  const service = new OperationalService(database);
  const operator = actor("study_operator", "actr_operator01", null);
  const study = applied(
    await service.createStudy(operator, {
      code: "m0103-aurora",
      idempotencyKey: "idem_m0103study1",
    }),
  );
  const studyFile = await snapshot(source, directory, "study.sqlite");
  const site = applied(
    await service.registerSite(actor("site_registrar", "actr_registra01", null), {
      studyId: study.id,
      code: "north",
      idempotencyKey: "idem_m0103site01",
    }),
  );
  const protocol = applied(
    await service.registerProtocol(operator, {
      studyId: study.id,
      label: "protocol-v1",
      idempotencyKey: "idem_m0103ptcl01",
    }),
  );
  const amendment = applied(
    await service.registerAmendment(operator, {
      protocolId: protocol.id,
      code: "amendment-a",
      idempotencyKey: "idem_m0103amnd01",
    }),
  );
  applied(
    await service.createObligationPlan(operator, {
      amendmentId: amendment.id,
      obligations: [{ code: "training", mandatory: true }],
      idempotencyKey: "idem_m0103plan01",
    }),
  );
  applied(
    await service.approveObligationPlan(operator, {
      amendmentId: amendment.id,
      idempotencyKey: "idem_m0103appr01",
    }),
  );
  applied(
    await service.generateSiteTasks(operator, {
      amendmentId: amendment.id,
      idempotencyKey: "idem_m0103task01",
    }),
  );
  const contributor = actor("site_contributor", "actr_contrib001", site.id);
  const execution = applied(await service.getSiteExecution(contributor, site.id, amendment.id));
  const taskId = execution.tasks[0]?.id;
  if (taskId === undefined) {
    throw new Error("missing task");
  }
  const submittedEvidence = applied(
    await service.submitEvidence(contributor, {
      taskId,
      idempotencyKey: "idem_m0103submit1",
    }),
  );
  const submitted = await snapshot(source, directory, "submitted.sqlite");
  applied(
    await service.acceptEvidence(actor("evidence_reviewer", "actr_review001", site.id), {
      evidenceId: submittedEvidence.id,
      expectedVersion: submittedEvidence.version,
      idempotencyKey: "idem_m0103accept1",
    }),
  );
  const accepted = await snapshot(source, directory, "accepted.sqlite");
  applied(
    await service.activateSite(actor("activation_authority", "actr_author001", site.id), {
      siteId: site.id,
      amendmentId: amendment.id,
      expectedSiteVersion: site.version,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m0103activ1",
    }),
  );
  const activated = await snapshot(source, directory, "activated.sqlite");
  database.close();
  return {
    directory,
    study: studyFile,
    submitted,
    accepted,
    activated,
    studyId: study.id,
    evidenceId: submittedEvidence.id,
    submittedEvidenceVersion: submittedEvidence.version,
    siteId: site.id,
    siteVersion: site.version,
    amendmentId: amendment.id,
  };
}

export async function assertPreservation(template: string, item: Corruption): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-keep-"));
  const broken = path.join(dir, "broken.sqlite");
  const destination = path.join(dir, "destination.sqlite");
  copyFileSync(template, broken);
  copyFileSync(template, destination);
  item.apply(broken);
  const sourceBytes = readFileSync(broken);
  const destinationBytes = readFileSync(destination);
  assert.equal(validateSqliteDatabase(broken), item.code, item.name);
  const restored = await restoreSqliteDatabase(broken, destination);
  assert.deepEqual(restored, { outcome: "failed", code: item.code });
  assert.equal(readFileSync(destination).equals(destinationBytes), true, item.name);
  assert.equal(readFileSync(broken).equals(sourceBytes), true, item.name);
  assert.deepEqual(sqliteRecoveryBlockers(destination), []);
  assert.deepEqual(sqliteRecoveryBlockers(broken), []);
}

export function sqlUpdate(
  table: string,
  column: string,
  literal: string,
  where = "",
): (file: string) => void {
  return (file) => {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec(`UPDATE ${table} SET ${column} = ${literal}${where}`);
    db.close();
  };
}

function prefixedSamples(prefix: string): readonly (readonly [string, string])[] {
  const body = "m0103ident01";
  return [
    ["prefix", `'nope_${body}'`],
    ["empty", "''"],
    ["length", `'${prefix}_short'`],
    ["character", `'${prefix}_${body}!'`],
    ["whitespace", `' ${prefix}_${body}'`],
    ["case", `'${prefix.toUpperCase()}_${body.toUpperCase()}'`],
  ];
}

function tokenSamples(): readonly (readonly [string, string])[] {
  return [
    ["empty", "''"],
    ["length", "'short'"],
    ["character", "'actr badactor'"],
    ["whitespace", "' actr_operator01'"],
    ["case", "'ACTR_OPERATOR01'"],
  ];
}

function identifierCorruptions(): Corruption[] {
  const prefixed: readonly (readonly [string, string, string, string])[] = [
    ["study id", "studies", "id", "stdy"],
    ["study tenant", "studies", "tenant_id", "tnt"],
    ["site id", "sites", "id", "site"],
    ["protocol id", "protocols", "id", "ptcl"],
    ["amendment id", "amendments", "id", "amnd"],
    ["plan id", "plans", "id", "plan"],
    ["task id", "tasks", "id", "task"],
    ["evidence id", "evidence", "id", "evdn"],
    ["activation id", "activations", "id", "actv"],
    ["audit event id", "audits", "event_id", "evt"],
  ];
  const tokens: readonly (readonly [string, string, string])[] = [
    ["study actor", "studies", "created_by"],
    ["plan approver", "plans", "approved_by"],
    ["evidence submitter", "evidence", "submitted_by"],
    ["activation actor", "activations", "actor_id"],
    ["idempotency actor", "idempotency", "actor_id"],
    ["idempotency correlation", "idempotency", "correlation_id"],
    ["audit actor", "audits", "actor_id"],
    ["audit command id", "audits", "command_id"],
  ];
  const cases: Corruption[] = [];
  for (const [label, table, column, prefix] of prefixed) {
    const where = table === "audits" ? " WHERE position = (SELECT MIN(position) FROM audits)" : "";
    for (const [variant, literal] of prefixedSamples(prefix)) {
      cases.push({
        name: `${label} ${variant}`,
        code: "domain_invariant",
        apply: sqlUpdate(table, column, literal, where),
      });
    }
  }
  for (const [label, table, column] of tokens) {
    const where =
      table === "audits"
        ? " WHERE position = (SELECT MIN(position) FROM audits)"
        : table === "idempotency"
          ? " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)"
          : "";
    for (const [variant, literal] of tokenSamples()) {
      cases.push({
        name: `${label} ${variant}`,
        code: "domain_invariant",
        apply: sqlUpdate(table, column, literal, where),
      });
    }
  }
  cases.push({
    name: "idempotency key empty",
    code: "domain_invariant",
    apply: sqlUpdate(
      "idempotency",
      "key",
      "''",
      " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)",
    ),
  });
  cases.push({
    name: "idempotency key length",
    code: "domain_invariant",
    apply: sqlUpdate(
      "idempotency",
      "key",
      "'short'",
      " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)",
    ),
  });
  cases.push({
    name: "idempotency key character",
    code: "domain_invariant",
    apply: sqlUpdate(
      "idempotency",
      "key",
      "'idem badkey'",
      " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)",
    ),
  });
  cases.push({
    name: "idempotency key whitespace",
    code: "domain_invariant",
    apply: sqlUpdate(
      "idempotency",
      "key",
      "' idem_m0103key01'",
      " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)",
    ),
  });
  cases.push({
    name: "idempotency key case",
    code: "domain_invariant",
    apply: sqlUpdate(
      "idempotency",
      "key",
      "'IDEM_M0103KEY01'",
      " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)",
    ),
  });
  return cases;
}

function versionCorruptions(): Corruption[] {
  const targets = [
    "tasks",
    "plans",
    "protocols",
    "amendments",
    "studies",
    "sites",
    "evidence",
    "activations",
  ];
  const cases: Corruption[] = [];
  for (const table of targets) {
    cases.push({
      name: `${table} version zero`,
      code: "domain_invariant",
      apply: sqlUpdate(table, "version", "0"),
    });
    cases.push({
      name: `${table} version negative`,
      code: "domain_invariant",
      apply: sqlUpdate(table, "version", "-1"),
    });
    cases.push({
      name: `${table} version fraction`,
      code: "domain_invariant",
      apply: sqlUpdate(table, "version", "1.5"),
    });
  }
  cases.push({
    name: "task version text",
    code: "domain_invariant",
    apply: sqlUpdate("tasks", "version", "'nope'"),
  });
  return cases;
}

function reshapeTasks(
  file: string,
  includeVersion: boolean,
  versionType: "INTEGER" | "TEXT",
): void {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = OFF");
  const versionColumn = includeVersion ? `version ${versionType} NOT NULL,` : "";
  const versionSelect = includeVersion ? ", version" : "";
  db.exec(`CREATE TABLE tasks_shape (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    study_id TEXT NOT NULL,
    site_id TEXT NOT NULL,
    amendment_id TEXT NOT NULL,
    obligation_code TEXT NOT NULL,
    ${versionColumn}
    PRIMARY KEY (id)
  )`);
  db.exec(
    `INSERT INTO tasks_shape (id, tenant_id, study_id, site_id, amendment_id, obligation_code${versionSelect})
     SELECT id, tenant_id, study_id, site_id, amendment_id, obligation_code${versionSelect} FROM tasks`,
  );
  db.exec("DROP TABLE tasks");
  db.exec("ALTER TABLE tasks_shape RENAME TO tasks");
  db.close();
}

export const corruptions: readonly Corruption[] = [
  ...identifierCorruptions(),
  ...versionCorruptions(),
  {
    name: "task version column missing",
    code: "malformed_schema",
    apply: (file) => {
      reshapeTasks(file, false, "INTEGER");
    },
  },
  {
    name: "task version column text",
    code: "malformed_schema",
    apply: (file) => {
      reshapeTasks(file, true, "TEXT");
    },
  },
  {
    name: "plan status unknown",
    code: "domain_invariant",
    apply: sqlUpdate("plans", "status", "'retired'"),
  },
  {
    name: "plan status empty",
    code: "domain_invariant",
    apply: sqlUpdate("plans", "status", "''"),
  },
  {
    name: "approved plan without approver",
    code: "domain_invariant",
    apply: sqlUpdate("plans", "approved_by", "NULL"),
  },
  {
    name: "site status unknown",
    code: "domain_invariant",
    apply: sqlUpdate("sites", "status", "'nope'"),
  },
  {
    name: "evidence state unknown",
    code: "domain_invariant",
    apply: sqlUpdate("evidence", "state", "'bogus'"),
  },
  {
    name: "activation readiness unknown",
    code: "domain_invariant",
    apply: sqlUpdate("activations", "readiness", "'maybe'"),
  },
  {
    name: "idempotency fingerprint empty",
    code: "domain_invariant",
    apply: sqlUpdate("idempotency", "fingerprint", "''"),
  },
  {
    name: "idempotency fingerprint not json",
    code: "domain_invariant",
    apply: sqlUpdate("idempotency", "fingerprint", "'not-json'"),
  },
  {
    name: "idempotency fingerprint not canonical",
    code: "domain_invariant",
    apply: sqlUpdate("idempotency", "fingerprint", `'{"z":1,"a":2}'`),
  },
  {
    name: "idempotency fingerprint too long",
    code: "domain_invariant",
    apply: (file) => {
      const db = new DatabaseSync(file);
      db.prepare("UPDATE idempotency SET fingerprint = ?").run("x".repeat(4097));
      db.close();
    },
  },
  {
    name: "idempotency command outside the persisted set",
    code: "domain_invariant",
    apply: sqlUpdate("idempotency", "command_type", "'study:read'"),
  },
  {
    name: "idempotency tenant grammar",
    code: "domain_invariant",
    apply: sqlUpdate(
      "idempotency",
      "tenant_id",
      "'not-a-tenant'",
      " WHERE rowid = (SELECT MIN(rowid) FROM idempotency)",
    ),
  },
  {
    name: "obligation code grammar",
    code: "domain_invariant",
    apply: sqlUpdate("plan_obligations", "code", "'BAD'"),
  },
  {
    name: "obligation mandatory out of range",
    code: "domain_invariant",
    apply: sqlUpdate("plan_obligations", "mandatory", "2"),
  },
  {
    name: "obligation position negative",
    code: "domain_invariant",
    apply: sqlUpdate("plan_obligations", "position", "-1"),
  },
  {
    name: "sequence value negative",
    code: "domain_invariant",
    apply: sqlUpdate("sequences", "value", "-1"),
  },
  {
    name: "sequence prefix unknown",
    code: "domain_invariant",
    apply: sqlUpdate("sequences", "prefix", "'nope'", " WHERE prefix = 'stdy'"),
  },
];

function actor(role: string, actorId: string, siteId: string | null): TrustedExecutionContext {
  const permissions = permissionsForRole(role);
  if (permissions === null) {
    throw new Error("missing role");
  }
  return createLocalTestExecutionContext({
    actorId,
    actorType: "human",
    tenantId,
    siteId,
    permissions,
    correlationId: "cor_m0103chain1",
  });
}

function applied<T>(result: { outcome: string; value?: T }): T {
  if (result.outcome !== "applied" || result.value === undefined) {
    throw new Error(result.outcome);
  }
  return result.value;
}

async function snapshot(source: string, directory: string, name: string): Promise<string> {
  const destination = path.join(directory, name);
  const result = await backupSqliteDatabase(source, destination);
  if (result.outcome !== "promoted") {
    throw new Error(result.code);
  }
  const code = validateSqliteDatabase(destination);
  if (code !== null) {
    throw new Error(code);
  }
  return destination;
}
