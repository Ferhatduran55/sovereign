/**
 * Wall-clock adapter for real-time multiplayer session lifecycle only.
 *
 * This must never be used by simulation rules, scoring, AI, or seeded world generation. The Worker
 * entry uses epoch milliseconds only to persist guest disconnect times and enforce the real-time
 * reconnect grace period across pause and save/resume.
 */
export function sessionNowMs(): number {
  return Date.now();
}
