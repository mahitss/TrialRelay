# ADR-0010: Server-managed synthetic demo sessions

- Status: Accepted for the local demo.
- Date: 2026-12-11

## Context

M004 let the browser send `X-Demo-Fixture` on every request. That header selects a server-owned catalog entry. It is not a session, and a page can change it without the server remembering the previous choice.

## Decision

The command center keeps demo actors in memory. `POST /api/demo/session` accepts a catalog key and sets an `HttpOnly`, `SameSite=Strict` cookie. The session id is a 32-byte random value. A separate CSRF token is returned in the JSON body and must be echoed on later mutations. Switching fixtures invalidates the previous session. Reset and shutdown clear every session.

The cookie is not a credential and not an Atlassian principal. The process still starts only in explicit local demo mode.

## Consequences

Normal API calls no longer send a fixture header. The UI keeps the CSRF token in memory for the page lifetime. A reload calls `GET /api/session` with the cookie and receives the token again. There is no production login in this milestone.
