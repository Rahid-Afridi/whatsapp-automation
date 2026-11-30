# Security review

- **Identity and access.** Protected user configuration, scrypt passwords, live TOTP replay protection, rate limits, HTTPS-only session cookies, Origin checks, idle timeout and scoped access. Jobs and contacts are checked against the active workspace and account.
- **Reviewed actions.** The approval validates the exact action, requester, reviewer, schedule and expiry. The service rechecks consent and account or workspace pause at handoff and completion. The scheduler only changes local job state.
- **WhatsApp links.** The only external destinations the workspace generates are its fixed WhatsApp Web URL and validated Click to Chat phone links. Prefilling is explicit and defaults off. Operator evidence never represents provider delivery verification.
- **Audit and retention.** Live audit entries are keyed and append-only. Offline checkpoint verification supports the previous release's audit encoding. Local activity and completed personal job copies expire according to retention. Deployment controls must address database encryption, backups, archived data, and separately managed audit and consent records.
- **Production checks.** Verify HTTPS configuration, access and account linking on the intended device. Rehearse backup and restore, keep secrets separate, and review deployment security independently before using real conversations.

See the [personal account setup](live-setup.md) for runtime requirements and database upgrade steps.
