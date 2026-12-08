import { createHash } from "node:crypto";

import type { AuditEvent } from "@trialrelay/domain";

import { fingerprint } from "./fingerprint.ts";

/**
 * Local chain. It detects edits relative to this genesis.
 * Rewriting the whole file and recomputing the chain forges a new history.
 * This is not immutability, non-repudiation, or independent authentication.
 */
export const AUDIT_GENESIS_LABEL = "trialrelay-audit-genesis-v1";
export const AUDIT_GENESIS_HASH = createHash("sha256").update(AUDIT_GENESIS_LABEL).digest("hex");

export interface AuditLink {
  readonly eventId: string;
  readonly previousHash: string;
  readonly hash: string;
}

export interface AuditIntegrity {
  readonly algorithm: "sha256";
  readonly genesis: string;
  readonly entries: AuditLink[];
}

export function emptyAuditIntegrity(): AuditIntegrity {
  return { algorithm: "sha256", genesis: AUDIT_GENESIS_HASH, entries: [] };
}

export function hashAuditEvent(previousHash: string, event: AuditEvent): string {
  return createHash("sha256")
    .update(
      fingerprint({
        previousHash,
        eventId: event.eventId,
        tenantId: event.tenantId,
        siteId: event.siteId,
        actorId: event.actorId,
        commandId: event.commandId,
        operation: event.operation,
        targetEntity: event.targetEntity,
        previousVersion: event.previousVersion,
        resultingVersion: event.resultingVersion,
        outcome: event.outcome,
        reasonCode: event.reasonCode,
        timestamp: event.timestamp,
      }),
    )
    .digest("hex");
}

export function extendAuditChain(
  integrity: AuditIntegrity,
  existing: readonly AuditEvent[],
  event: AuditEvent,
): AuditIntegrity {
  if (existing.length !== integrity.entries.length) {
    throw new Error("audit_chain_gap");
  }
  const prior = existing.at(-1);
  if (prior !== undefined) {
    const order =
      event.timestamp.localeCompare(prior.timestamp) || event.eventId.localeCompare(prior.eventId);
    if (order <= 0) {
      throw new Error("audit_order");
    }
  }
  const previousHash = integrity.entries.at(-1)?.hash ?? integrity.genesis;
  return {
    algorithm: "sha256",
    genesis: integrity.genesis,
    entries: [
      ...integrity.entries,
      { eventId: event.eventId, previousHash, hash: hashAuditEvent(previousHash, event) },
    ],
  };
}

export function verifyAuditChain(
  audits: readonly AuditEvent[],
  integrity: AuditIntegrity,
): { code: string; message: string } | null {
  if (integrity.genesis !== AUDIT_GENESIS_HASH) {
    return { code: "audit_genesis", message: "The audit genesis is not the local chain genesis." };
  }
  const sorted = [...audits].sort(
    (left, right) =>
      left.timestamp.localeCompare(right.timestamp) || left.eventId.localeCompare(right.eventId),
  );
  for (let index = 0; index < audits.length; index += 1) {
    if (sorted[index]?.eventId !== audits[index]?.eventId) {
      return {
        code: "audit_reordered",
        message: "Audit order does not match timestamp and event id.",
      };
    }
  }
  if (integrity.entries.length !== audits.length) {
    return { code: "audit_missing", message: "The audit chain length does not match the events." };
  }
  let previous = integrity.genesis;
  for (let index = 0; index < audits.length; index += 1) {
    const event = audits[index];
    const link = integrity.entries[index];
    if (event === undefined || link === undefined) {
      return { code: "audit_missing", message: "An audit link is missing." };
    }
    if (link.eventId !== event.eventId || link.previousHash !== previous) {
      return {
        code: "audit_broken_link",
        message: "An audit link does not follow the previous hash.",
      };
    }
    const expected = hashAuditEvent(previous, event);
    if (link.hash !== expected) {
      return { code: "audit_hash", message: "An audit hash does not match the event." };
    }
    previous = link.hash;
  }
  return null;
}
