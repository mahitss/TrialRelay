import { randomBytes, timingSafeEqual } from "node:crypto";

import type { DemoFixture } from "./demo-identity.ts";

export const SESSION_COOKIE = "tr_demo_session";
const IDLE_MS = 15 * 60 * 1000;
const ABSOLUTE_MS = 4 * 60 * 60 * 1000;

export interface DemoClock {
  now(): number;
}

export interface IssuedSession {
  readonly id: string;
  readonly csrfToken: string;
  readonly fixture: DemoFixture;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
}

interface SessionRow {
  readonly fixture: DemoFixture;
  readonly csrfToken: string;
  readonly createdAt: number;
  lastSeen: number;
}

/**
 * In-memory synthetic demo sessions. This is not an authentication store.
 * Identifiers stay in this object and are not written to the operational database.
 */
export class DemoSessionStore {
  private readonly sessions = new Map<string, SessionRow>();
  private readonly clock: DemoClock;
  private readonly random: () => string;

  constructor(clock: DemoClock, random: () => string = randomSessionId) {
    this.clock = clock;
    this.random = random;
  }

  create(fixture: DemoFixture): IssuedSession {
    const now = this.clock.now();
    const id = this.random();
    const csrfToken = this.random();
    this.sessions.set(id, { fixture, csrfToken, createdAt: now, lastSeen: now });
    return this.issue(id, fixture, csrfToken, now, now);
  }

  read(id: string): IssuedSession | "invalid" | "expired" {
    const row = this.sessions.get(id);
    if (row === undefined) {
      return "invalid";
    }
    const now = this.clock.now();
    if (now - row.createdAt >= ABSOLUTE_MS || now - row.lastSeen >= IDLE_MS) {
      this.sessions.delete(id);
      return "expired";
    }
    row.lastSeen = now;
    return this.issue(id, row.fixture, row.csrfToken, row.createdAt, now);
  }

  invalidate(id: string): void {
    this.sessions.delete(id);
  }

  invalidateAll(): void {
    this.sessions.clear();
  }

  size(): number {
    return this.sessions.size;
  }

  private issue(
    id: string,
    fixture: DemoFixture,
    csrfToken: string,
    createdAt: number,
    seenAt: number,
  ): IssuedSession {
    return {
      id,
      csrfToken,
      fixture,
      idleExpiresAt: new Date(seenAt + IDLE_MS).toISOString(),
      absoluteExpiresAt: new Date(createdAt + ABSOLUTE_MS).toISOString(),
    };
  }
}

export function randomSessionId(): string {
  return randomBytes(32).toString("base64url");
}

export function csrfMatches(expected: string, presented: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(presented);
  if (left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export function sessionCookie(id: string, clear = false): string {
  const value = clear ? "" : id;
  const maxAge = clear ? "Max-Age=0" : "Max-Age=14400";
  return `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; ${maxAge}`;
}

export function cookieValue(
  header: string | undefined,
  name: string,
): { readonly duplicate: true } | { readonly duplicate: false; readonly value: string | null } {
  if (header === undefined || header.length === 0) {
    return { duplicate: false, value: null };
  }
  const parts = header.split(";").map((part) => part.trim());
  let found: string | null = null;
  for (const part of parts) {
    const separator = part.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    if (part.slice(0, separator) !== name) {
      continue;
    }
    if (found !== null) {
      return { duplicate: true };
    }
    found = part.slice(separator + 1);
  }
  return { duplicate: false, value: found };
}
