# WhatsApp Automation OS

A self-hosted dashboard for WhatsApp Business messaging, scheduling, independent approvals, shared inbox and manual handoffs. It starts in a local simulator with synthetic data. Live mode uses the Meta WhatsApp Business Cloud API.

## Run the simulator

Requires Node.js 24 or newer. There are no npm dependencies.

```sh
npm start
```

Open <http://127.0.0.1:3000>. The demo sign-in form pre-fills the workspace and password. Select **Operator** to draft a reply from the inbox, then sign out and select **Reviewer** to approve it. After the scheduler runs, open the job to see a simulated delivery receipt. Select **Owner** to manage accounts, publish workflow versions, export reports or pause workspace dispatch.

Run the automated HTTP and integration suite with `npm test`. The app can also run locally with `docker compose up --build`. The Compose service binds to localhost and stores demo state in a named volume.

## Implemented workflows

- **Messaging.** Text, quoted replies, supported media, approved body-only templates, reply buttons, lists, reactions and location pins. Contacts require explicit recorded opt-in. A signed inbound opt-out blocks dispatch. Free-form text and media require a recent inbound message.
- **Review and scheduling.** Every external action requires a different authorized reviewer. The recorded approval binds the exact action, recipient, schedule and expiry. The worker checks eligibility again before dispatch. The request API deduplicates submissions and the worker avoids resending after an ambiguous response.
- **Inbox and contacts.** Search retained webhook conversations, filter unread, assign an operator, update local state, import contacts and record consent evidence. The inbox displays only messages received or sent through this system.
- **Workflows and command center.** Versioned keyword triggers create replies for review. Operators can test a rule with a sample before an administrator publishes it. An explicit command format creates an editable, typed draft, with optional model-assisted wording in live mode.
- **Operations.** Roles and account scopes, TOTP in live mode, provider account probing, account pause, workspace emergency stop, attempt records, keyed audit chain with offline checkpoint verification in live mode, CSV reports and local retention.
- **Manual handoffs.** Personal messages and app-specific actions use reviewed, scheduled handoffs. Eligible live handoffs can open the verified target in WhatsApp and record operator evidence.

## Connect Meta

Follow the [live setup guide](docs/live-setup.md) to configure a Meta business test number, secrets, HTTPS and a signed webhook. Verify a real delivered message before using the integration with customers.

The [requirements review](docs/requirements.md) maps all 18 specification modules, records choices made when the PDFs differ, and lists the remaining integration and release work. See the [security review](docs/security-review.md) for threat controls, verification and deployment gates.

## Layout

- `src/server.js` serves the dashboard and scoped HTTP routes, validates webhooks and handles identity.
- `src/engine.js` owns action validation, policy checks, approval binding, queue transitions and provider event reconciliation.
- `src/provider.js` implements the simulator and official Cloud API adapter.
- `src/store.js` defines the SQLite schema, transactions and audit chain.
- `public/` contains the web interface.
- `test/` exercises the server and worker using synthetic events and a mocked Graph API.
