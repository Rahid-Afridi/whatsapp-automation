# Meta test-account setup

Use a Meta developer app in a WhatsApp Business portfolio, a Meta-provided test phone number, and an authorized test recipient. This repository has exercised the adapter using a mock Graph server and the local simulator. The provider integration requires validation with your Meta credentials, app subscriptions and current API version.

## Configure the workspace

1. Install Node.js 24 or newer and copy `.env.example` to `.env`. Set `APP_MODE=live` and use a separate database from the simulator.
2. Configure one operator and a separate reviewer or owner in a JSON file readable only by the service. Set `USERS_FILE` to its absolute path. Each entry needs `id`, `workspace`, `role`, `hash` and `totp`. Optionally include `accounts` with the exact UUIDs the user can access. Omit `accounts` for workspace-wide account access. Roles are `owner`, `admin`, `operator`, `reviewer` and `auditor`. To provision access, update the protected file and restart the service. Revocation of active sessions is available under **Workspace**.
3. Generate a long, unique password for each user and pass it to `npm run --silent hash-password` on standard input. Set `hash` to the output. Generate a unique base32 TOTP secret of at least 32 characters for each user and enroll it in their authenticator using a secure provisioning channel. The service requires a fresh six-digit code at sign-in.
4. Set `META_GRAPH_VERSION` to a currently supported Graph API version. Keep `META_APP_SECRET`, `WEBHOOK_VERIFY_TOKEN` and `META_TOKEN_<PHONE_NUMBER_ID>` in the environment or a protected secret store. The verify token is an independently generated random secret. Use a Meta credential scoped to the configured phone account. Template verification needs permission to read WhatsApp Business Account templates in addition to messaging permissions.
5. Run `npm start`. Keep the Node listener on a private interface. Use an HTTPS reverse proxy, expose `/v1/webhooks/meta` to Meta and secure dashboard access for your operators. Forward the webhook request body unchanged. Live session cookies require HTTPS. Configure load and request limits at the reverse proxy.

## Onboard the number and verify delivery

1. Sign in as an owner or administrator and select **Accounts → Add account**. Enter the Meta **Phone number ID** and **WhatsApp Business Account ID**. Select **Test connection** to verify that the token can read the selected phone account.
2. In the Meta developer app, set the webhook callback URL to the HTTPS URL ending in `/v1/webhooks/meta`. Set the same verify token and subscribe to the `messages` field for the configured Business Account. The server verifies the challenge, checks the raw POST signature, and matches events to the configured business and phone IDs.
3. Add an authorized test contact with consent evidence in **Contacts**. Send an inbound message from the test recipient to open the 24-hour service window, then check **Inbox**. For a message outside the window, register a body-only positional template from WhatsApp Manager under **Business tools**, using its exact body text and locale. Live dispatch checks that the same version is currently approved in Meta.
4. Draft a message as an operator. Approve it using another authorized identity. Verify the outbound WhatsApp message and recorded delivery status in **Jobs & schedules**. Provider acceptance alone places the job in **Verifying**. A delivered or read event advances it to **Succeeded**.
5. Test inbound opt-out using `STOP`, `UNSUBSCRIBE` or `OPT OUT`. Test duplicate webhook events, account pause, emergency stop and recovery before enabling any real workflow.

## Optional drafting assistance

Set `OPENAI_MODEL` to a model that supports structured outputs and `OPENAI_API_KEY` to a scoped key. The command center offers a checkbox to draft the message from instructions. The model receives the operator's drafting text. Recipient resolution, consent checks and review happen inside the workspace. Keep personal or confidential data out of drafting instructions unless your provider and data processing arrangements cover that use.

## Media, retention and recovery

Live uploads require `MEDIA_SCANNER` pointing to ClamAV `clamscan` or an equivalent executable using its compatible stdin and exit-code contract. Keep the scanner signatures current. The provided container runs the simulator and leaves scanner installation to the live environment. The application checks file size and signature, scans before upload, and stores a provider reference. Supported formats are JPEG, PNG, PDF, MP4 video and MP4 audio, subject to Meta's media codec and format restrictions.

Run one service instance with a private, durable SQLite volume. Limit filesystem access to the service account, encrypt the volume, and use [SQLite online backup](https://sqlite.org/backup.html) or a clean shutdown followed by a volume backup. Rehearse restore with the secret configuration kept separately. Treat the database and backups as sensitive because retained messages and consent records contain customer data.

The local retention worker removes old message copies, delivery receipts and local media references. Contact and audit records follow a separate operational lifecycle. Provider-hosted copies must be managed using provider controls. An interrupted send is **Uncertain** and is never automatically resent. A signed callback can reconcile it. Investigate in Meta before creating any replacement job.

Provider policies, eligibility, billing, and product capabilities can change. Use the official sources for the configured account and region. [Meta developer documentation](https://developers.facebook.com/docs/whatsapp/) · [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)
