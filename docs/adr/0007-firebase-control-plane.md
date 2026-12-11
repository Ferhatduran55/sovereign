# 0007 — Firebase is the remote multiplayer control plane

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** Phase 4 currently uses a host-authoritative browser Worker and WebRTC DataChannels. Remote
  play needs a trusted way to create invite-only rooms and exchange WebRTC setup data across networks, but
  Firebase must not become a second simulation authority or a high-frequency game-state transport.
- **Decision:** Use Firebase Anonymous Auth for browser identity, Realtime Database for short-lived room
  membership/presence/SDP setup, and trusted Cloud Functions with the Admin SDK for room/invite lifecycle,
  capacity, expiry and optional short-lived TURN credentials. Keep gameplay commands, snapshots, deltas and
  saves on the existing host-authoritative WebRTC DataChannel. Keep LAN copy/paste independent. Use an
  external TURN service when direct ICE connectivity is unavailable; Firebase/Blaze does not supply TURN.
  Begin invite-only; public matchmaking and server-authoritative simulation are out of scope.
- **Consequences:** Firebase can coordinate players on separate networks without receiving game state.
  Firebase Security Rules and server Functions become security-critical and require emulator-backed tests.
  The host browser must remain online; there is no host migration. Public Firebase client config is not a
  secret, while Admin and TURN secrets must remain server-side. Costs are usage-based and need budgets,
  quotas, expiry cleanup and monitoring. Cross-network readiness cannot be claimed until physical network
  tests with STUN and TURN are complete.
- **Plan:** [Phase 4.4](../plans/0006-firebase-remote-multiplayer.md)
- **Development contract:** [Firebase multiplayer skill](../../.agents/skills/firebase-multiplayer/skill.json)
