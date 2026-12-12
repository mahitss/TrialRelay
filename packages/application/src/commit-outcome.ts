/**
 * How a caller should treat a finished command.
 * `transact` today returns the business outcome only when the adapter did not throw.
 * A thrown error must be classified before the HTTP layer reports success or failure.
 */
export type CommitDisposition =
  "not_committed" | "committed" | "committed_follow_up_required" | "unknown";
