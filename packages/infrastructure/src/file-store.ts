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
      "recovery_candidate_listing_failed",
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
  const classifiedTemps = tempBodies.map((candidate) => ({
    path: candidate.path,
    body: classify(store, candidate.path, validate),
  }));
  const marker = readMarker(store, filePath);
  if (marker.kind === "malformed") {
    return blocked("commit_marker_malformed", "The commit marker cannot be read as a digest.");
  }
  if ((marker.kind === "legacy" || marker.kind === "v1") && !original.present) {
    return blocked("commit_marker_orphaned", "A commit marker exists without a destination.");
  }
  if ((marker.kind === "legacy" || marker.kind === "v1") && original.present && !original.valid) {
    return blocked(
      "commit_state_ambiguous",
      "A commit marker exists beside an invalid destination.",
    );
  }
  if (
    (marker.kind === "legacy" || marker.kind === "v1") &&
    original.valid &&
    original.raw !== undefined &&
    marker.destination !== sha256(Buffer.from(original.raw, "utf8"))
  ) {
    return blocked("commit_marker_mismatch", "The commit marker does not match the destination.");
  }
  const committed =
    (marker.kind === "legacy" || marker.kind === "v1") &&
    original.valid &&
    original.raw !== undefined;
  if (committed && original.raw !== undefined) {
    const holdingClass = classify(store, holdingPath(filePath), validate);
    const restoreClass = classify(store, restorePath(filePath), validate);
    const backupClass = classify(store, backupPath(filePath), validate);
    if (
      classifiedTemps.some(
        (candidate) => candidate.body.kind === "invalid" || candidate.body.kind === "unreadable",
      )
    ) {
      return blocked(
        "recovery_candidate_conflict",
        "An unresolved temporary file remains beside the committed destination.",
      );
    }
    if (
      classifiedTemps.some(
        (candidate) => candidate.body.kind === "valid" && candidate.body.raw !== original.raw,
      )
    ) {
      return blocked(
        "recovery_candidate_conflict",
        "A temporary file differs from the committed destination.",
      );
    }
    if (restoreClass.kind === "invalid" || restoreClass.kind === "unreadable") {
      return blocked(
        "recovery_candidate_conflict",
        "An unresolved restore candidate remains beside the committed destination.",
      );
    }
    if (restoreClass.kind === "valid" && restoreClass.raw !== original.raw) {
      return blocked(
        "recovery_candidate_conflict",
        "A restore candidate differs from the committed destination.",
      );
    }
    if (backupClass.kind === "invalid" || backupClass.kind === "unreadable") {
      return blocked("corrupt_backup", "A backup exists and does not validate.");
    }
    if (backupClass.kind === "valid" && backupClass.raw !== original.raw) {
      return blocked("backup_mismatch", "The backup and the committed destination differ.");
    }
    if (holdingClass.kind === "invalid" || holdingClass.kind === "unreadable") {
      return blocked("corrupt_holding", "A holding file exists and does not validate.");
    }
    const allowlist = classifiedTemps
      .filter((candidate) => candidate.body.kind === "valid" && candidate.body.raw === original.raw)
      .map((candidate) => candidate.path);
    if (holdingClass.kind === "valid") {
      if (
        marker.kind === "v1" &&
        marker.previous === sha256(Buffer.from(holdingClass.raw, "utf8"))
      ) {
        allowlist.push(holdingPath(filePath));
      } else {
        return blocked(
          "holding_unproven",
          "The holding file is not proven to be the previous destination for this commit.",
        );
      }
    }
    if (restoreClass.kind === "valid" && restoreClass.raw === original.raw) {
      allowlist.push(restorePath(filePath));
    }
    for (const candidate of allowlist) {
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
      return { action: "load", raw: original.raw };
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
    if (
      classifiedTemps.some(
        (candidate) =>
          candidate.body.kind === "invalid" ||
          candidate.body.kind === "unreadable" ||
          candidate.body.kind === "valid",
      )
    ) {
      return blocked(
        "recovery_candidate_conflict",
        "A temporary file remains beside an uncommitted destination.",
      );
    }
    if (holding.present) {
      return blocked("holding_unproven", "A holding file remains without commit provenance.");
    }
    if (restore.present) {
      return blocked("abandoned_restore", "A restore candidate remains without commit provenance.");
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
      (error instanceof Error &&
        (error.message === "holding_exists" ||
          error.message === "commit_marker_malformed" ||
          error.message === "commit_marker_mismatch" ||
          error.message === "holding_unproven"))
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
  let names: string[];
  try {
    names = store.list(path.dirname(filePath));
  } catch {
    throw new Error("persistence_recovery:recovery_candidate_listing_failed");
  }
  const backup = inspect(store, backupPath(filePath), validate);
  const original = inspect(store, filePath, validate);
  if (!backup.valid || backup.raw === undefined) {
    throw new Error("persistence_recovery:backup_restore_validation_failed");
  }
  if (original.valid) {
    throw new Error("persistence_recovery:restore_refused");
  }
  const base = path.basename(filePath);
  const anyTemp = names.some((name) => name.startsWith(`${base}.`) && name.endsWith(".tmp"));
  if (
    anyTemp ||
    inspect(store, holdingPath(filePath), validate).present ||
    inspect(store, restorePath(filePath), validate).present ||
    store.exists(commitPath(filePath))
  ) {
    throw new Error("persistence_recovery:backup_restore_conflict");
  }
  try {
    commitOperationalFile(filePath, backup.raw, store, validate, { backup: false });
  } catch (error) {
    if (error instanceof PersistenceCommittedError) {
      throw error;
    }
    throw new Error("persistence_recovery:backup_restore_commit_failed", { cause: error });
  }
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
    const marker = readMarker(store, filePath);
    if (marker.kind === "malformed") {
      throw new Error("commit_marker_malformed");
    }
    const currentDigest = sha256(Buffer.from(current, "utf8"));
    if (
      (marker.kind === "legacy" || marker.kind === "v1") &&
      marker.destination === currentDigest
    ) {
      try {
        if (store.exists(holding)) {
          if (marker.kind !== "v1") {
            throw new Error("holding_unproven");
          }
          const held = store.read(holding);
          if (marker.previous !== sha256(held)) {
            throw new Error("holding_unproven");
          }
          store.remove(holding);
        }
        store.remove(commitPath(filePath));
      } catch (error) {
        if (error instanceof Error && error.message === "holding_unproven") {
          throw error;
        }
        throw new PersistenceCommittedError("persistence_committed_cleanup_failed");
      }
    } else {
      throw new Error("commit_marker_mismatch");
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
    const previous = sha256(store.read(holding));
    store.write(commitPath(filePath), Buffer.from(`v1:${sha256(installed)}:${previous}`, "utf8"));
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

type CandidateClass =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly raw: string }
  | { readonly kind: "invalid"; readonly raw: string }
  | { readonly kind: "unreadable" };

function classify(store: FileStore, filePath: string, validate: RawValidator): CandidateClass {
  if (!store.exists(filePath)) {
    return { kind: "absent" };
  }
  let raw: string;
  try {
    raw = store.read(filePath).toString("utf8");
  } catch {
    return { kind: "unreadable" };
  }
  try {
    validate(raw);
    return { kind: "valid", raw };
  } catch {
    return { kind: "invalid", raw };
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

function readMarker(
  store: FileStore,
  filePath: string,
):
  | { kind: "absent" }
  | { kind: "malformed" }
  | { kind: "legacy"; destination: string }
  | { kind: "v1"; destination: string; previous: string } {
  if (!store.exists(commitPath(filePath))) {
    return { kind: "absent" };
  }
  try {
    const text = store.read(commitPath(filePath)).toString("utf8").trim();
    if (/^[a-f0-9]{64}$/.test(text)) {
      return { kind: "legacy", destination: text };
    }
    const versioned = /^v1:([a-f0-9]{64}):(none|[a-f0-9]{64})$/.exec(text);
    if (versioned?.[1] !== undefined && versioned[2] !== undefined) {
      return { kind: "v1", destination: versioned[1], previous: versioned[2] };
    }
    return { kind: "malformed" };
  } catch {
    return { kind: "malformed" };
  }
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
