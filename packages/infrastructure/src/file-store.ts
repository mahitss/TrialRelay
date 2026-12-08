import { createHash, randomUUID } from "node:crypto";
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

/** Thrown only after the new destination has been validated. The new bytes stay authoritative. */
export class PersistenceCommittedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PersistenceCommittedError";
  }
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
  let names: string[];
  try {
    names = store.list(path.dirname(filePath));
  } catch {
    return blocked(
      "list_failed",
      "The directory listing failed, so candidates could not be compared.",
    );
  }
  const temps = names
    .filter((name) => name.startsWith(`${path.basename(filePath)}.`) && name.endsWith(".tmp"))
    .map((name) => path.join(path.dirname(filePath), name));
  const original = inspect(store, filePath, validate);
  const backup = inspect(store, backupPath(filePath), validate);
  const holding = inspect(store, holdingPath(filePath), validate);
  const restore = inspect(store, restorePath(filePath), validate);
  const tempBodies = temps.map((candidate) => ({
    path: candidate,
    body: inspect(store, candidate, validate),
  }));
  const validTemps = tempBodies.filter((candidate) => candidate.body.valid);
  if (validTemps.length > 1) {
    return blocked("multiple_candidates", "More than one valid temporary file is present.");
  }
  const validTemp = validTemps[0];
  const committed =
    original.valid && original.raw !== undefined && markerMatches(store, filePath, original.raw);
  if (committed && original.raw !== undefined) {
    const leftovers = [
      ...temps.map((candidate) => candidate),
      holdingPath(filePath),
      restorePath(filePath),
    ].filter((candidate) => store.exists(candidate));
    for (const candidate of leftovers) {
      try {
        store.remove(candidate);
      } catch {
        return blocked("cleanup_failed", "A committed file remains beside a leftover candidate.");
      }
    }
    try {
      if (store.exists(commitPath(filePath))) {
        store.remove(commitPath(filePath));
      }
    } catch {
      return blocked("cleanup_failed", "The commit marker could not be removed.");
    }
    return { action: "load", raw: original.raw };
  }
  if (original.valid && original.raw !== undefined) {
    if (backup.present && backup.valid && backup.raw !== original.raw) {
      return blocked("backup_mismatch", "The backup and the original are both valid and differ.");
    }
    if (backup.present && !backup.valid) {
      return blocked("corrupt_backup", "A backup exists and does not validate.");
    }
    if (holding.present && holding.valid && holding.raw !== original.raw) {
      return blocked(
        "uncommitted_conflict",
        "A holding file differs from an uncommitted original.",
      );
    }
    if (holding.present && !holding.valid) {
      return blocked("corrupt_holding", "A holding file exists and does not validate.");
    }
    if (validTemp !== undefined && validTemp.body.raw !== original.raw) {
      return blocked("recovery_conflict", "A valid temporary file differs from the original.");
    }
    if (restore.present && restore.valid && restore.raw !== original.raw) {
      return blocked(
        "abandoned_restore",
        "An uncommitted restore candidate differs from the original.",
      );
    }
    if (restore.present && !restore.valid) {
      return blocked("abandoned_restore", "An uncommitted restore candidate does not validate.");
    }
    for (const candidate of [...temps, holdingPath(filePath), restorePath(filePath)]) {
      if (!store.exists(candidate)) {
        continue;
      }
      try {
        store.remove(candidate);
      } catch {
        return blocked("cleanup_failed", "An invalid leftover file could not be removed.");
      }
    }
    return { action: "load", raw: original.raw };
  }
  if (
    !original.present &&
    holding.valid &&
    holding.raw !== undefined &&
    validTemp === undefined &&
    !restore.present
  ) {
    store.rename(holdingPath(filePath), filePath);
    return { action: "load", raw: holding.raw };
  }
  if (!original.present && validTemp !== undefined) {
    return blocked("temp_candidate", "A temporary file exists and has not been committed.");
  }
  if (!original.present && (holding.present || restore.present)) {
    return blocked(
      "abandoned_restore",
      "A recovery candidate exists without a committed original.",
    );
  }
  if (!original.present && backup.valid) {
    return blocked(
      "backup_available",
      "The original is missing and a valid backup was not restored.",
    );
  }
  if (
    original.present &&
    !original.valid &&
    backup.valid &&
    validTemp === undefined &&
    !holding.present &&
    !restore.present
  ) {
    return blocked(
      "backup_available",
      "The original is corrupt and a valid backup was not restored.",
    );
  }
  if (
    original.present &&
    !original.valid &&
    validTemp === undefined &&
    !holding.present &&
    !restore.present &&
    !backup.present
  ) {
    validate(store.read(filePath).toString("utf8"));
  }
  if (original.present && !original.valid) {
    return blocked("corrupt_original", "The original file is corrupt.");
  }
  if (
    !original.present &&
    !backup.present &&
    !holding.present &&
    !restore.present &&
    validTemps.length === 0
  ) {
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
    try {
      if (store.exists(temporary)) {
        store.remove(temporary);
      }
    } catch {
      throw new Error("persistence_temp_cleanup_failed", { cause: error });
    }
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
    if (
      error instanceof PersistenceCommittedError ||
      (error instanceof Error && error.message === "holding_exists")
    ) {
      throw error;
    }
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
  if (
    temps.length > 0 ||
    inspect(store, holdingPath(filePath), validate).present ||
    inspect(store, restorePath(filePath), validate).present ||
    store.exists(commitPath(filePath))
  ) {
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
  const holding = holdingPath(filePath);
  if (store.exists(commitPath(filePath)) && store.exists(filePath)) {
    const current = store.read(filePath).toString("utf8");
    if (markerMatches(store, filePath, current)) {
      try {
        if (store.exists(holding)) {
          store.remove(holding);
        }
        store.remove(commitPath(filePath));
      } catch {
        throw new PersistenceCommittedError("persistence_committed_cleanup_failed");
      }
    } else {
      throw new Error("holding_exists");
    }
  }
  if (store.exists(holding) || store.exists(restorePath(filePath))) {
    throw new Error("holding_exists");
  }
  if (!store.exists(filePath)) {
    store.rename(temporary, filePath);
    const installed = store.read(filePath);
    validate(installed.toString("utf8"));
    return;
  }
  store.rename(filePath, holding);
  try {
    store.rename(temporary, filePath);
  } catch (error) {
    store.rename(holding, filePath);
    throw error;
  }
  let installed: Buffer;
  try {
    installed = store.read(filePath);
    validate(installed.toString("utf8"));
  } catch (error) {
    rollbackUncommitted(store, filePath, holding);
    throw error;
  }
  try {
    store.write(commitPath(filePath), Buffer.from(sha256(installed), "utf8"));
  } catch (error) {
    rollbackUncommitted(store, filePath, holding);
    throw error;
  }
  try {
    store.remove(holding);
    store.remove(commitPath(filePath));
  } catch {
    throw new PersistenceCommittedError("persistence_committed_cleanup_failed");
  }
}

function rollbackUncommitted(store: FileStore, filePath: string, holding: string): void {
  const restore = restorePath(filePath);
  store.rename(filePath, restore);
  store.rename(holding, filePath);
  try {
    store.remove(restore);
  } catch {
    // The original is back. The uncommitted candidate remains for recovery.
  }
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

function restorePath(filePath: string): string {
  return `${filePath}.restore`;
}

function commitPath(filePath: string): string {
  return `${filePath}.commit`;
}

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function markerMatches(store: FileStore, filePath: string, raw: string): boolean {
  if (!store.exists(commitPath(filePath))) {
    return false;
  }
  try {
    return store.read(commitPath(filePath)).toString("utf8") === sha256(Buffer.from(raw, "utf8"));
  } catch {
    return false;
  }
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
