# PDF requirements and Python release coverage

The four PDFs describe a hybrid Business API and interface-automation system. The latest project direction uses FastAPI and personal WhatsApp without the Business API. The application uses WhatsApp's published chat links for direct handoffs and sends operators to the signed-in application for other actions.

| SRS/UI module | Python release |
| --- | --- |
| 01 Identity | Sign-in, workspace scopes, approved roles, live TOTP and session revocation. |
| 02 Accounts | Personal account records and pause. Previous Business API accounts are archived. |
| 03 Inbox | Local activity notes and read-only archival messages where available. Personal inbox remains in WhatsApp. |
| 04 Messages | Personal text drafts and reviewed links. Reply, react, edit, delete and forward in WhatsApp. |
| 05 Media | Reviewed instructions for attachments, audio and media. The operator uses WhatsApp's uploader. |
| 06 Contacts | Scoped search, local records and append-only consent evidence. Device contacts are edited through a handoff. |
| 07 Groups | Reviewed group, community and announcement handoffs. |
| 08 Publishing | Scheduled and reviewed status or channel work. Operator evidence records completion. |
| 09 Calls | Reviewed call handoff and recipient consent. The operator places the call in WhatsApp. |
| 10 Business tools | Reviewed access to business settings in the native interface. Business API integration is removed. |
| 11 Command center | Typed action catalog and operation-specific forms. The former optional model integration is removed. |
| 12 Workflows | Draft, separate review, schedule, handoff and evidence. No personal inbox trigger or remote workflow connector. |
| 13 Scheduler | SQLite job queue, IANA time zones, expiry, pause, cancellation and idempotent submission. |
| 14 Approvals | Independent reviewers and sealed action content, schedule, reviewer and expiry. |
| 15 Engines | Personal chat link, WhatsApp Web handoff and a local simulator. |
| 16 Reports | Account status totals, scoped job history and audit CSV. Provider delivery metrics are unavailable. |
| 17 Audit | Append-only keyed live audit chain, offline verification, checkpoint validation and emergency stop. |
| 18 Settings | Retention, role-based session revocation and privacy or account handoffs. |

Personal WhatsApp actions depend on the controls WhatsApp exposes to the active user and device. The project does not emulate a WhatsApp client, reuse session cookies, or bypass account controls. Operator evidence is separate from technical delivery receipts.
