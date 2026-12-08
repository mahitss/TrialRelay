export interface OperationalMigration {
  readonly fromVersion: number;
  readonly toVersion: number;
  apply(state: unknown): unknown;
}

export interface MigrationPlan {
  readonly sourceVersion: number;
  readonly targetVersion: number;
  readonly steps: readonly OperationalMigration[];
}

export function planMigrations(
  sourceVersion: number,
  targetVersion: number,
  migrations: readonly OperationalMigration[],
): MigrationPlan {
  if (!isVersion(sourceVersion) || !isVersion(targetVersion)) {
    throw new Error("migration_plan:invalid_migration_version");
  }
  const outgoing = new Map<number, OperationalMigration>();
  for (const migration of migrations) {
    if (
      typeof migration.apply !== "function" ||
      !isVersion(migration.fromVersion) ||
      !isVersion(migration.toVersion) ||
      migration.fromVersion === migration.toVersion
    ) {
      throw new Error("migration_plan:invalid_migration_version");
    }
    if (migration.toVersion < migration.fromVersion) {
      throw new Error("migration_plan:backward_migration");
    }
    if (outgoing.has(migration.fromVersion)) {
      throw new Error("migration_plan:duplicate_transition");
    }
    outgoing.set(migration.fromVersion, migration);
  }
  const steps: OperationalMigration[] = [];
  const seen = new Set<number>([sourceVersion]);
  let version = sourceVersion;
  while (version !== targetVersion) {
    const step = outgoing.get(version);
    if (step === undefined) {
      throw new Error("migration_plan:migration_gap");
    }
    if (step.toVersion > targetVersion) {
      throw new Error("migration_plan:migration_overshoot");
    }
    if (seen.has(step.toVersion)) {
      throw new Error("migration_plan:migration_cycle");
    }
    steps.push(step);
    seen.add(step.toVersion);
    version = step.toVersion;
  }
  for (const migration of migrations) {
    if (!steps.includes(migration)) {
      throw new Error("migration_plan:unreachable_migration");
    }
  }
  if (version !== targetVersion) {
    throw new Error("migration_plan:migration_target_mismatch");
  }
  return { sourceVersion, targetVersion, steps };
}

function isVersion(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
