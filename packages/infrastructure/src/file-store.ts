import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export type RawValidator = (raw: string) => void;

/**
 * Narrow file operations so tests can fail one step.
 * Node on Windows does not replace an existing file with rename.
 */
export interface FileStore {
  exists(filePath: string): boolean;
  read(filePath: string): Buffer;
  write(filePath: string, data: Buffer): void;
  remove(filePath: string): void;
  rename(from: string, to: string): void;
  list(directory: string): string[];
}

export function nodeFileStore(): FileStore {
  return {
    exists: (filePath) => existsSync(filePath),
    read: (filePath) => readFileSync(filePath),
    write: (filePath, data) => {
      writeFileSync(filePath, data);
    },
    remove: (filePath) => {
      unlinkSync(filePath);
    },
    rename: (from, to) => {
      renameSync(from, to);
    },
    list: (directory) => readdirSync(directory),
  };
}

export function memoryFileStore(initial: Record<string, Buffer> = {}): FileStore {
  const files = new Map<string, Buffer>(Object.entries(initial));
  return {
    exists: (filePath) => files.has(filePath),
    read: (filePath) => {
      const value = files.get(filePath);
      if (value === undefined) {
        const error = new Error("ENOENT") as NodeJS.ErrnoException;
        error.code = "ENOENT";
        throw error;
      }
      return Buffer.from(value);
    },
    write: (filePath, data) => {
      files.set(filePath, Buffer.from(data));
    },
    remove: (filePath) => {
      files.delete(filePath);
    },
    rename: (from, to) => {
      const value = files.get(from);
      if (value === undefined) {
        throw new Error("ENOENT");
      }
      if (files.has(to)) {
        throw new Error("EEXIST");
      }
      files.set(to, value);
      files.delete(from);
    },
    list: (directory) =>
      [...files.keys()]
        .filter((filePath) => path.dirname(filePath) === directory)
        .map((filePath) => path.basename(filePath)),
  };
}

export type PersistenceDiagnosis =
  | { readonly action: "initialize" }
  | { readonly action: "load"; readonly raw: string }
  | { readonly action: "blocked"; readonly code: string; readonly message: string };

export function diagnosePersistence(
  filePath: string,
  store: FileStore,
  validate: RawValidator,
): PersistenceDiagnosis {
  const original = inspect(store, filePath, validate);
  const backup = inspect(store, backupPath(filePath), validate);
  const holding = inspect(store, holdingPath(filePath), validate);
  const temps = temporaryPaths(filePath, store).map((candidate) => ({
    path: candidate,
    body: inspect(store, candidate, validate),
  }));
  const validTemp = temps.find((candidate) => candidate.body.valid);
  if (original.valid && original.raw !== undefined) {
    if (backup.present && backup.valid && backup.raw !== original.raw) {
      return blocked("backup_mismatch", "The backup and the original are both valid and differ.");
    }
    if (backup.present && !backup.valid) {
      return blocked("corrupt_backup", "A backup exists and does not validate.");
    }
    if (holding.present) {
      return blocked("recovery_conflict", "A holding file remains beside a valid original.");
    }
    if (validTemp !== undefined && validTemp.body.raw !== original.raw) {
      return blocked("recovery_conflict", "A valid temporary file differs from the original.");
    }
    for (const candidate of temps) {
      store.remove(candidate.path);
    }
    return { action: "load", raw: original.raw };
  }
  if (!original.present && holding.valid && holding.raw !== undefined && validTemp === undefined) {
    store.rename(holdingPath(filePath), filePath);
    return { action: "load", raw: holding.raw };
  }
  if (!original.present && !backup.present && (validTemp !== undefined || holding.present)) {
    return blocked("temp_candidate", "A temporary file exists without an original database.");
  }
  if (!original.present && backup.valid) {
    return blocked(
      "backup_available",
      "The original is missing and a valid backup was not restored.",
    );
  }
  if (original.present && !original.valid && backup.valid) {
    return blocked(
      "backup_available",
      "The original is corrupt and a valid backup was not restored.",
    );
  }
  if (original.present && !original.valid) {
    if (validTemp !== undefined || holding.present) {
      return blocked("recovery_conflict", "A candidate file exists beside a corrupt original.");
    }
    validate(store.read(filePath).toString("utf8"));
    return blocked("corrupt_original", "The original file is corrupt.");
  }
  if (!original.present && !backup.present) {
    return { action: "initialize" };
  }
  return blocked("unrecoverable", "No authoritative database copy could be selected.");
}

export function commitOperationalFile(
  filePath: string,
  serialized: string,
  store: FileStore,
  validate: RawValidator,
  options: { readonly backup: boolean },
): void {
  const temporary = `${filePath}.${String(process.pid)}.${randomUUID()}.tmp`;
  try {
    store.write(temporary, Buffer.from(serialized, "utf8"));
  } catch (error) {
    throw new Error("persistence_temp_write_failed", { cause: error });
  }
  let reread: string;
  try {
    reread = store.read(temporary).toString("utf8");
    validate(reread);
  } catch (error) {
    removeQuietly(store, temporary);
    throw new Error("persistence_temp_invalid", { cause: error });
  }
  if (options.backup) {
    if (store.exists(backupPath(filePath))) {
      removeQuietly(store, temporary);
      throw new Error("persistence_backup_exists");
    }
    try {
      store.write(backupPath(filePath), store.read(filePath));
    } catch (error) {
      removeQuietly(store, temporary);
      throw new Error("persistence_backup_failed", { cause: error });
    }
  }
  try {
    replaceDestination(store, temporary, filePath, validate);
  } catch (error) {
    throw new Error("persistence_replace_failed", { cause: error });
  }
}

export function restoreFromBackup(
  filePath: string,
  store: FileStore,
  validate: RawValidator,
): void {
  const backup = inspect(store, backupPath(filePath), validate);
  const original = inspect(store, filePath, validate);
  if (!backup.valid || backup.raw === undefined) {
    throw new Error("persistence_recovery:corrupt_backup");
  }
  if (original.valid) {
    throw new Error("persistence_recovery:restore_refused");
  }
  const temps = temporaryPaths(filePath, store).filter(
    (candidate) => inspect(store, candidate, validate).valid,
  );
  if (temps.length > 0 || inspect(store, holdingPath(filePath), validate).present) {
    throw new Error("persistence_recovery:recovery_conflict");
  }
  store.write(filePath, Buffer.from(backup.raw, "utf8"));
  validate(store.read(filePath).toString("utf8"));
}

function replaceDestination(
  store: FileStore,
  temporary: string,
  filePath: string,
  validate: RawValidator,
): void {
  if (!store.exists(filePath)) {
    store.rename(temporary, filePath);
    validate(store.read(filePath).toString("utf8"));
    return;
  }
  const holding = holdingPath(filePath);
  if (store.exists(holding)) {
    throw new Error("holding_exists");
  }
  store.rename(filePath, holding);
  try {
    store.rename(temporary, filePath);
  } catch (error) {
    try {
      store.rename(holding, filePath);
    } catch {
      throw new Error("persistence_irrecoverable", { cause: error });
    }
    throw error;
  }
  try {
    store.remove(holding);
  } catch (error) {
    restoreHolding(store, filePath, holding);
    throw new Error("persistence_cleanup_failed", { cause: error });
  }
  validate(store.read(filePath).toString("utf8"));
}

function restoreHolding(store: FileStore, filePath: string, holding: string): void {
  const parked = `${filePath}.restore`;
  store.rename(filePath, parked);
  store.rename(holding, filePath);
  store.remove(parked);
}

function inspect(
  store: FileStore,
  filePath: string,
  validate: RawValidator,
): { present: boolean; valid: boolean; raw?: string } {
  if (!store.exists(filePath)) {
    return { present: false, valid: false };
  }
  try {
    const raw = store.read(filePath).toString("utf8");
    validate(raw);
    return { present: true, valid: true, raw };
  } catch {
    return { present: true, valid: false };
  }
}

function temporaryPaths(filePath: string, store: FileStore): string[] {
  const directory = path.dirname(filePath);
  const base = path.basename(filePath);
  let names: string[];
  try {
    names = store.list(directory);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith(`${base}.`) && name.endsWith(".tmp"))
    .map((name) => path.join(directory, name));
}

function backupPath(filePath: string): string {
  return `${filePath}.bak`;
}

function holdingPath(filePath: string): string {
  return `${filePath}.holding`;
}

function removeQuietly(store: FileStore, filePath: string): void {
  try {
    if (store.exists(filePath)) {
      store.remove(filePath);
    }
  } catch {
    // Cleanup is best-effort when the failed write left nothing.
  }
}

function blocked(code: string, message: string): PersistenceDiagnosis {
  return { action: "blocked", code, message };
}

export function ensureDirectory(filePath: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
}
