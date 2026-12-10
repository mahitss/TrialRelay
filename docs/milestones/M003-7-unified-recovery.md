# M003.7 — Unified recovery

Status: Implemented on `fix/m003-7-unified-recovery`. Not merged by the implementation agent. Not deployed. Not verified on Forge.

Base: `main` at `980c8a5f81c9d47af9fd11426cd8b9a15d71ad91` (M003.6, pull request #17, merged). CI on that main commit succeeded in run `48386221958`.

`classify` is the only candidate reader used by startup and backup restoration. A failed read is `unreadable`, not absent. A failed listing is `recovery_candidate_listing_failed`.

Commit markers:

- `v1:<destination sha256>:<previous sha256 or none>` is written after the installed destination validates. The previous digest is the parked `.holding` bytes. Holding may be deleted only when that digest matches.
- A bare 64-character digest from M003.4 through M003.6 still identifies the destination. It does not prove a holding file, so holding is kept and startup blocks.
- Any other text, including a future version such as `v9:`, is malformed. Nothing is deleted.

Without a marker, a valid destination is loaded only when no temporary, holding, restore, or unresolved backup candidate remains. An invalid readable temporary file is kept.

The commit point is the marker write. Cleanup of a proven holding file and the marker is later. There is no `fsync` and no multi-process lock. This is not crash-proof storage.
