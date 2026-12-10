# ADR-0011: Local HTTP security boundary

- Status: Accepted for the loopback demo.
- Date: 2026-12-11

## Context

The M004 server buffered request bodies without a limit and mapped every thrown error to `persistence_failure`.

## Decision

Mutations require `Origin: http://127.0.0.1:<port>`, a matching CSRF token, and `Content-Type: application/json`. Duplicate `Content-Type`, `Origin`, `Cookie`, and `Sec-Fetch-Site` headers are rejected. Bodies over 16 KiB receive `413`. URLs over 2048 characters receive `414`. The server sets header and request timeouts. Responses send a server-generated correlation id and a CSP without `unsafe-eval`. HSTS is not sent on plain HTTP.

`Sec-Fetch-Site`, when present, must be `same-origin` or `none`. Missing `Origin` fails closed. Node test clients must send the loopback origin. That is the development-tool rule, not an open exception.

## Consequences

The browser page is the only intended caller. A cross-site form cannot read the CSRF token. Diagnostics record the route, category, and correlation id, not bodies, cookies, or actor objects.
