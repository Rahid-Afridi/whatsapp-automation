# WhatsApp Personal Workspace

A Python 3.12 and FastAPI workspace for planning and reviewing actions on your own WhatsApp account. Pages are rendered with Jinja2 and HTML forms. There is no custom JavaScript, Node.js runtime, WhatsApp Business API token or webhook.

## Run locally

```sh
uv sync --locked
uv run --locked python -m app
```

Open <http://127.0.0.1:3000>. The demo uses sample contacts and prefilled sign-in. Sign in as **Operator**, prepare an action, sign out and approve it as **Reviewer**, then sign back in as **Operator** to open the simulated handoff and record completion.

Run `uv run --locked pytest` for the test suite or `docker compose up --build` for a container with a persistent SQLite volume. Set environment variables directly, or use `uv run --env-file .env --locked python -m app` for local configuration.

## Personal account workflow

1. Add a personal account and record recipient consent where applicable.
2. Draft an action, choose the target and optionally schedule it. A separate user reviews the exact action.
3. Open the approved handoff when it is due. For a direct chat the workspace generates a supported WhatsApp chat link. Other actions open WhatsApp Web so you can find the group, setting or update in the signed-in app.
4. Verify the active account and apply the action in WhatsApp. Record the outcome in the workspace.

The operation catalog covers personal messages, replies and reactions, chat changes, contacts, media, calls, groups, communities, status, channels, account settings and privacy. WhatsApp itself still handles sign-in and the final action. The workspace schedules and opens reviewed work, and records operator evidence. It does not monitor personal conversations, press Send, or report verified WhatsApp delivery.

The [personal account setup](docs/live-setup.md), [requirements review](docs/requirements.md) and [security review](docs/security-review.md) describe deployment, feature coverage and migration.

## Source layout

- `app/main.py` contains the FastAPI application and typed API endpoints.
- `app/workspace.py` contains the scheduler and action, consent and review rules.
- `app/auth.py` contains sign-in, TOTP, role and session policy.
- `app/db.py` contains the SQLite schema and audit-chain verification.
- `app/templates/` and `app/static/` contain the server-rendered dashboard.
