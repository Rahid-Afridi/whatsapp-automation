# Security and capability review

This review compares the UI/UX specification, SRS, Hybrid Automation Handbook and advanced research blueprint with the implementation. The [requirements review](requirements.md) tracks feature coverage across the 18 specified modules. The controls below address observed gaps in the previous release.

| Area | Change | Verification |
| --- | --- | --- |
| Tenant isolation | Deployment-owned workspace, phone ID and Business Account ID bindings govern account registration, webhook ingestion and Graph calls. Workspace roles and account scopes still govern dashboard access. | Cross-workspace registration and account reads return a denial. Signed webhooks are routed by exact provider identity. |
| Identity and sessions | Private identity and binding files, TOTP replay protection, host-only secure live cookies, exact HTTPS Origin, live idle expiry, and identity fingerprints. Longer operations recheck session state before committing changes or calling a provider. | Tests cover replay, wrong Origin, expired sessions, valid login and account scoping. |
| Approval integrity | HMAC seals bind the exact action, workspace, account, requester, schedule, reviewer and expiry. The worker revalidates consent, permission, job content and published workflow state. | Modified actions fail before dispatch. The approved schedule survives a provider rate limit, and ambiguous sends are reconciled without resend. |
| User data | Consent history records effective time, actor and evidence. Stale webhook opt-outs cannot overwrite a newer consent decision. Live audit uses keyed contact references. SQLite and sidecar files are restricted to service access. | Tests exercise the opt-out history, stale-event ordering and immutable evidence. |
| Audit recovery | Live audit events use a keyed chain with startup verification and a read-only verification command. Checkpoints stored separately can detect truncation. | Tests verify valid chains, forged events and missing anchored history. |
| Upload and process boundaries | Live media scanning remains mandatory. Concurrent buffered uploads are bounded. The demo container is non-root, drops Linux capabilities and mounts its root filesystem read-only. | The test suite exercises media scope and file validation. Docker health checks verify the restricted image starts. |
| Human action routing | Only an approved, due, eligible job can open a WhatsApp handoff. The destination is fixed to WhatsApp or a validated phone link. Draft text never enters the link. Completion is operator evidence. | Tests cover early access, reviewer access, cross-workspace access, dispatch pause, and safe URL construction. |

## Deployment gates

- Complete [live onboarding](live-setup.md) with a Meta test number and capture actual delivery and inbound response evidence for each applicable feature.
- Terminate HTTPS at a trusted proxy, restrict dashboard ingress, and protect encrypted storage, backups and secrets separately. Enable and verify webhook mutual TLS at the proxy if available for the Meta subscription. [Meta webhook guidance](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
- Test key backup and restore, retention and deletion across backups, load, recovery, and group or calling entitlements in the intended deployment. Obtain independent penetration testing before treating the system as production approved.
- Interactive menus, reactions and location pins use the official Business Cloud API with recorded consent, a service window and independent review. Personal-account actions go through WhatsApp's own UI, with a reviewed handoff for app-specific features such as groups, status, calls, privacy, storage and account changes. [Meta Cloud API collection](https://www.postman.com/meta/whatsapp-business-platform/overview) · [WhatsApp click to chat](https://faq.whatsapp.com/5913398998672934/) · [WhatsApp terms](https://www.whatsapp.com/legal/terms-of-service)
