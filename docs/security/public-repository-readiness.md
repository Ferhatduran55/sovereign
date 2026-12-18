# Public Repository Readiness — Sovereign

**Review date:** 2026-12-18  
**Reviewed checkout:** `7498c343846ef0c1780f2cdb5ec0129399965088`  
**Repository state at review:** private; the reviewer had admin visibility through the configured GitHub connection.  
**Purpose:** identify what must be reviewed before making the repository public. This is a risk assessment, not a guarantee that no secret exists and not approval to change visibility or rewrite history.

## 1. Executive result

- The current checkout was clean and contained no ignored `.env.local`, `.secret.local`, service-account file, private key, or credential file in the inspected workspace.
- The only sensitive-looking tracked filename was `.env.example`; its Firebase values are blank templates.
- A temporary mirror clone included all remote branches and pull-request refs: 144 commits and 2,121 packed objects. A custom pattern scan inspected 1,241 text blob/commit/tag objects up to 5 MB each.
- The scan produced 18 potential matches. Manual inspection classified them as test fixtures, deliberately invalid inputs, or dummy resume/TURN credentials; no live private key or recognized live token was found by this scan.
- Commit metadata needs a separate privacy decision: 11 unique commits contain non-GitHub-noreply author/committer email identities. One commit (`d23204fca524…`) uses a Gmail-domain identity and is reachable from 14 branch refs; ten other commits use Arena-domain identities. Addresses are intentionally not reproduced here.
- Operational deployment/project metadata appears in several docs. It is not automatically a secret, but publishing it expands infrastructure visibility and should be an explicit decision.

**Go/no-go:** do not make the repository public solely on the basis of this custom scan. Complete the full-history scanner review, commit-identity decision, operational-metadata review, and live Firebase/Vercel security checks below.

## 2. Scope and limitations

The review covered the current tracked tree, sensitive-looking filenames including ignored files, all refs in a temporary mirror clone, reachable blob/commit/tag objects with binary-safe pattern matching, and commit author/committer domains. It did not prove:

- that every custom high-entropy secret format was detected;
- that binary files, large objects, external issue/PR comments, deployment logs, or connected-app content are safe;
- that Firebase RTDB/Auth/Functions, Vercel, TURN, or Google Cloud settings are secure;
- that old deployed clients or external backups do not contain credentials;
- that publishing previous commits is safe after only scanning `HEAD`.

Run a maintained secret scanner over full history and manually review its findings. Deleting a file in the latest commit does not remove it from Git history. Making a repository public can expose every branch, tag, and retained pull-request ref, not only `master`.

## 3. Information classification

### 3.1 Never publish or send to a client/model log

- Firebase Admin SDK service-account JSON, private keys, client email/private key IDs, and Admin environment credentials.
- `TURN_SHARED_SECRET`, long-lived TURN username/password pairs, coturn REST secrets, and any credential that can mint relay access.
- Firebase Auth ID/refresh tokens, GitHub/npm/Vercel/Google Cloud tokens, webhook passcodes, cookies, and browser local-storage exports.
- Campaign resume tokens and host save files containing roster credentials. `GuestIdentityStore` and save v12 deliberately persist resume material; treat exports as confidential.
- Raw room/member/presence/database exports, user-identifying analytics, crash reports, and unredacted SDP/ICE/debug logs. WebRTC candidates can reveal IP addresses even when no login token is present.
- One-use invite codes outside their intended delivery flow. Invite URLs necessarily carry the invite secret; redact them from screenshots, logs, analytics, and bug reports.

If any real value is found, remove it from the published surface and rotate it. History removal alone does not revoke a credential.

### 3.2 Public by design, but not a security boundary

The following Firebase web values are intended to appear in the browser bundle:

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_DATABASE_URL`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_FUNCTIONS_REGION`

A Firebase web API key is not equivalent to an Admin private key. Security comes from Anonymous Auth enforcement, default-deny/member-scoped RTDB rules, trusted Functions validation, authorized domains, quotas/rate limits, monitoring, and optionally App Check where appropriate. Do not put Admin or TURN secrets in any `VITE_*` variable. Do not enable `VITE_FIREBASE_EMULATOR_HOST` in production.

STUN URLs are normally public. TURN URLs may be public, but their credentials must be short-lived and issued by a trusted backend.

### 3.3 Metadata requiring an explicit publishing decision

These are not automatically credentials, but may be removed or generalized if infrastructure details should remain private:

- `docs/status/current-phase.md`
- `docs/plans/0005-multiplayer.md`
- `docs/plans/0006-firebase-remote-multiplayer.md`
- deployment IDs, production project IDs, regional topology, internal branch names, and environment URLs in those documents

The production URL and Firebase web project configuration may already be publicly derivable from the deployed client. Redacting docs does not replace access controls. Avoid repeating real values in new reports; use placeholders.

### 3.4 Commit author and committer identities

Git publishes author/committer names and email addresses with commits. Review the 11 flagged commits before public release. If personal addresses should not be public, use GitHub's noreply identity for future work and plan a history rewrite with a mailmap/filter-repo process. Coordinate the rewrite before publishing because it changes commit hashes and affects every clone, branch, PR, and deployment reference. Do not run a rewrite as a side effect of a development task.

## 4. Required pre-public checklist

### Git and files

- [ ] Decide whether public access is actually necessary. Private-repository access through the approved Arena/GitHub App integration is preferable when it meets the model's needs; public visibility is not a prerequisite for this current authenticated checkout.
- [ ] Inventory every branch, tag, and pull-request ref that will become visible. Remove or rewrite unwanted refs only with explicit approval and a recovery plan.
- [ ] Run a current maintained scanner in both working-tree and full-history modes, with redaction enabled. Example for current Gitleaks versions: `gitleaks dir --redact .` and `gitleaks git --redact --log-opts="--all" .`; confirm the installed version's help because commands vary by release.
- [ ] Manually review all findings, including dummy-looking values. Test fixtures should use reserved `.test` domains and obvious non-credentials, as the current probes generally do.
- [ ] Review `git ls-files`, ignored local files, commit messages, author/committer metadata, issue/PR text, and attached logs/screenshots.
- [ ] Keep `.env`, `.env.*` except `.env.example`, `.secret.local`, `.firebase/`, dependency/build output, service-account keys, and local logs out of Git. Ignore rules are helpful but not a substitute for scanning.
- [ ] Do not commit real saves, browser storage, RTDB exports, SDP/ICE captures, invite links, or network debug logs.
- [ ] Decide and document the project license. No root `LICENSE` was present at review; making source visible does not itself grant open-source reuse rights. Also review third-party map, font, icon, and model licenses.

### Firebase, WebRTC, and Vercel

- [ ] Re-run Auth/RTDB/Functions emulator tests, including unauthenticated and non-member denial, invite replay, capacity, expiry, presence shape, and per-peer signaling writes.
- [ ] Review the deployed rules and Functions independently of the checked-in versions; confirm they match the intended release.
- [ ] Confirm trusted Functions derive UID/role/capacity/expiry from authenticated server context, store only invite hashes, and enforce atomic redemption.
- [ ] Review Anonymous Auth abuse controls, authorized domains, App Check where appropriate, budget alerts, quotas, rate limits, logging, and expiry cleanup. Firebase Blaze is usage-based and is not a TURN service.
- [ ] Keep TURN shared secrets in server-side secret storage and issue only short-lived credentials. Test restrictive NAT and relay fallback before claiming Internet readiness.
- [ ] Ensure Vercel contains only intended public browser config and non-secret operational settings. No Admin credentials, TURN shared secret, auth/resume token, or production emulator host may appear in client environment variables or build logs.
- [ ] Review deployment logs and preview/production access separately from repository visibility.

### Final approval

- [ ] Record scanner version, refs/commit range, findings and dispositions, reviewer, and date without copying secret values into the report.
- [ ] Rotate any exposed credential and verify old values fail.
- [ ] Obtain explicit user approval immediately before changing visibility. A development agent must not make the repository public on its own.

## 5. Current positive practices to preserve

- `.env.example` contains blank public-browser-config templates and labels them as non-secrets.
- `.gitignore` excludes local env/secret files, Firebase state, dependencies, and build output.
- Firebase browser config is parsed separately from trusted server configuration.
- ICE input rejects embedded endpoint credentials and bounds TURN fields.
- Resume credentials are designed to stay out of lobby projections and invite URLs.
- RTDB rules are intended to default to deny, and Functions tests cover anonymous identity, invite hashing, atomic redemption, capacity, and expiry.
- Existing docs repeatedly distinguish emulator/unit evidence from live cross-network evidence; retain that honesty.
