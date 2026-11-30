# Personal WhatsApp setup

## Configure the workspace

Run live mode on a POSIX host or in a Linux environment such as WSL or a container. Live mode checks POSIX permissions on the user configuration file. The local simulator also runs directly on Windows.

1. Set `APP_MODE=live`, a separate `DATABASE_PATH`, and `APP_ORIGIN` to the exact HTTPS origin seen by your browser, without a trailing slash. Run the Python service on a private listener behind your HTTPS reverse proxy. Preserve the Origin header and restrict public access to the workspace.
2. Create a JSON array of users in a service-private file with mode `0600` or `0400`. Set `USERS_FILE` to that path. Each entry needs `id`, `workspace`, `role`, `hash` and `totp`. Roles are `owner`, `admin`, `operator`, `reviewer` and `auditor`. Optionally include `accounts` with the account IDs the user can access. Omit this field for workspace-wide access.
3. Use `uv run --locked python -m app.admin hash-password` to generate the existing scrypt password hash format. Configure a unique Base32 TOTP secret of at least 32 characters per user. Enroll each authenticator privately and use two separate users for approval.
4. Generate a 32-byte `INTEGRITY_KEY` with `openssl rand -hex 32` for a new live database. For an existing database, use its original key. Store it separately and securely.
5. Start with `uv run --env-file .env --locked python -m app`, or inject the environment via your service manager. Open the workspace HTTPS URL.

## Use your account

Add a personal account under **Accounts & settings**. This is a workspace record. Sign in to WhatsApp from the WhatsApp app or its website as usual. The workspace handles its own session and never asks for a WhatsApp password, OTP, linked-device QR code or browser cookies.

Record consent where required, draft an action and have a separate user review it. **Open in WhatsApp** starts the handoff once it is due. For personal text, checking **Include the reviewed draft in the WhatsApp link** sends the text in the link to WhatsApp and may put it in browser history. Leave that option unchecked for private drafts. Verify the actual account and recipient before acting, then record the result in the workspace.

Personal delivery or read evidence comes from the operator. Scheduled jobs become ready in the workspace. The scheduler does not send a message while you are away.

[WhatsApp click to chat](https://faq.whatsapp.com/5913398998672934/) · [WhatsApp terms](https://www.whatsapp.com/legal/terms-of-service)

## Upgrade from the JavaScript release

Back up the database first. Stop the JavaScript service before opening the same database from Python. Retain `APP_ORIGIN`, `USERS_FILE` and the existing `INTEGRITY_KEY` in live mode. The Python release adds its own session and activity tables. Old sessions require a new sign-in. Previously approved actions need a new submission and review. Legacy Business API accounts and saved job and message records remain read-only. There are no outbound calls from the previous provider integration in this release.

The previous `META_*`, webhook and model-provider settings are no longer used. Use an encrypted storage volume and separate, access-controlled backups for live data. Verify the audit chain with `uv run --locked python -m app.admin verify-audit DATABASE [CHECKPOINT]`. Export the command output to separate immutable storage if you need to verify history against a saved checkpoint.
