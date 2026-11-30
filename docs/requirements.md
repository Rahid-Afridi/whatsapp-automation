# Requirements review

The UI/UX specification describes the dashboard and interaction states. The SRS defines requirements and release gates. The Hybrid Automation Handbook outlines implementation practices and routes unsupported operations to a human. The Advanced Technical Research & Implementation Blueprint expands the feature inventory and proposes a second automation plane. Its coverage, pricing, API version and availability figures are planning inputs. The starter ZIP and workbook referenced by the report were not among the four uploads or embedded in them.

The initial implementation uses Node.js 24, SQLite and browser-native modules in place of the proposed FastAPI, PostgreSQL, Redis and React deployment. It runs as a self-contained single-instance service with a durable queue. Official Business Cloud API integration and documented operator handoffs are the two supported execution routes. Browser and device adapters require account-specific availability and authorization. Randomized interaction timing, proxy isolation and backup extraction described in the research report are excluded from the execution design.

## SRS and UI traceability

| Module | Implemented | Remaining release work |
| --- | --- | --- |
| FR/UI-01 Identity | Workspace sign-in, TOTP, role/account scopes, idle timeout, Origin checks, session revocation | UI invitations, managed identity provisioning and role editing |
| FR/UI-02 Accounts | Simulator, Meta and manual accounts, tenant-bound Meta identity, provider probe, pause | OAuth onboarding and provider unlink |
| FR/UI-03 Inbox | Scoped stored history, search, unread, assign, local pin and archive | Native state synchronization and provider history import |
| FR/UI-04 Messages | Reviewable text, quotes, media, templates, reactions, lists, reply buttons, location pins and delivery reconciliation | Native edits, deletion, forwarding, polls and stickers through handoffs |
| FR/UI-05 Media | MIME and signature checks, live scanner, provider upload, reference selection and local reference removal | Authorized retrieval, browser preview, transcript, files and invoice retrieval |
| FR/UI-06 Contacts | Create, edit, search, labels, JSON import and append-only opt-in or opt-out evidence | Native contact integration and verified block controls |
| FR/UI-07 Groups | Reviewable group and community handoff with operator evidence | Eligible group API actions, group inventory and authorized summarization |
| FR/UI-08 Publishing | Draft and schedule an approval-bound publication handoff | Verified native publication, audience and attachment controls |
| FR/UI-09 Calls | Approval-bound call handoff | Calling eligibility, events, routing and consented audio processing |
| FR/UI-10 Business tools | Register, verify at dispatch and retire approved Meta template references | Profile and catalog sync, Flows, greetings and away rules |
| FR/UI-11 Command center | Typed text drafts with deterministic parsing and optional model-assisted wording | Multimodal inputs and additional command schemas |
| FR/UI-12 Workflows | Test, version, publish and pause bounded inbound keyword rules that create reviewable jobs | Graph editor, connectors, recurring and event-based triggers beyond inbound text |
| FR/UI-13 Scheduler | Durable jobs, UTC and original time zone, cancellation and attempts, bounded rate-limit retries and uncertain-outcome reconciliation | Dedicated worker infrastructure, generalized recurring schedules and operator reconciliation UI |
| FR/UI-14 Approvals | Independent approve, reject and revision decisions, keyed action, reviewer and expiry verification | Approval tiers and visual revision comparison |
| FR/UI-15 Engines | Scoped provider availability, connection probe and manual capability routing | Versioned capability evidence, automatic health thresholds, separate authorized adapters |
| FR/UI-16 Reports | Date/account filters, state counts, delivery counts and CSV | Response metrics, costs and long-term reporting |
| FR/UI-17 Audit | Append-only keyed chain, checkpoint verification, scoped search, CSV and emergency dispatch pause | Automated off-host checkpoint storage and incident acknowledgment |
| FR/UI-18 Settings | Configurable retention and account/privacy handoffs | Notification rules, language/theme, legal holds and backup management |

## Release gates

- Local integration tests and browser verification exercise synthetic data. The official-provider gate requires real Meta test onboarding and delivery evidence.
- Account-specific approvals are required before enabling any additional provider, device or business capabilities.
- Production targets in the SRS require load tests, deployment monitoring, encryption and backup/restore exercises, full accessibility testing and an independent security review. Availability, throughput, recovery objectives and WCAG conformance remain unverified.
- Confirm hosting region, geographic availability, expected traffic, production retention and budget before provisioning infrastructure.

The [security review](security-review.md) lists the verified security changes and outstanding deployment checks.
