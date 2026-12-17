# HTTP and WebSocket API

FastAPI serves `/v1`. Next.js forwards dashboard requests from `/api` to the same paths. Dashboard calls use the `simulator_admin` HTTP-only session cookie. Writes require the configured dashboard `Origin`. Paired Chrome uses a separate opaque credential. Identifiers in paths are 32 lowercase hex characters.

| Purpose | Method and path |
| --- | --- |
| Check database readiness | GET /health |
| Create, inspect or end admin session | POST /v1/auth/login, GET /v1/auth/me, POST /v1/auth/logout |
| Overview and live dashboard signals | GET /v1/overview, GET /v1/events |
| List and create provider configurations | GET /v1/providers, POST /v1/providers |
| Update, remove, test or inspect provider usage | PUT or DELETE /v1/providers/{id}, POST /v1/providers/{id}/test, GET /v1/providers/{id}/usage |
| Read, upsert or remove model overrides | GET or PUT /v1/models, DELETE /v1/models/{id} |
| Create, list, update or delete reusable scenarios | GET or POST /v1/scenarios, PUT or DELETE /v1/scenarios/{id} |
| Generate pair code, exchange it, list or revoke devices | POST /v1/devices/pair-code, POST /v1/device/pair, GET /v1/devices, DELETE /v1/devices/{id} |
| List, launch, operate, or update active sessions | GET /v1/sessions, POST /v1/sessions/batch, POST /v1/sessions/{id}/action, PATCH /v1/sessions/{id}, POST /v1/sessions/{id}/refresh |
| Review a draft or delivery | POST /v1/sessions/{id}/drafts/{message_id} |
| Read or change limits, stop or re-arm automation | GET or PUT /v1/settings, POST /v1/settings/emergency/{stop or reset} |
| Search, inspect or delete conversations | GET /v1/conversations, GET or DELETE /v1/conversations/{id} |
| Transcript pagination | GET /v1/conversations/{id}/messages?before={sequence}&limit=60 |
| Export transcript or request another evaluation | GET /v1/conversations/{id}/export/{csv or json}, POST /v1/conversations/{id}/evaluation |
| Comparative analytics and exports | GET /v1/analytics, GET /v1/analytics/export/{csv or json} |

The request models are in `backend/app/schemas.py`. Login expects `email` and `password`. The provider request contains `provider_name`, `provider_type`, `api_key`, `model_id`, `quota_group`, and optional limits. On edit, leave `api_key` out to preserve the current key. A session action contains `action` and optional `scenario_id`. Batch start accepts `mode`, `session_ids`, `scenario_id`, and individual `assignments` keyed by session ID. Draft review accepts `approve: true` or `false`. For uncertain delivery, these mean confirm observed delivery or dismiss without re-sending.

Conversation filters include `search`, `scenario_id`, `resolution`, ISO timestamps `start` and `end`, `page`, and `limit`. Invalid shapes return 422 with input values removed. Stale states return 409. Server-sent `update` messages invalidate dashboard data for authenticated clients. Periodic reconnect revalidates the admin session.

## Device wire protocol

Chrome opens `wss://BACKEND/v1/device/ws`. Send an `AUTH` frame containing `device_id` and `token` as the first frame. The backend validates the Chrome extension origin, looks up the credential digest, and replies with `DEVICE_CONNECTED` plus the emergency latch. The socket closes after 40 seconds without an event. `HEARTBEAT` every 15 seconds returns `HEARTBEAT_ACK` with the latest control state. Socket loss invalidates outstanding claims and pauses the device's active sessions. A fresh discovery restores availability before the operator resumes.

| Direction | Frame | Data |
| --- | --- | --- |
| Browser → backend | SESSION_DISCOVERED | Browser identity and current bounded DOM snapshot |
| Browser → backend | INCOMING_MESSAGE, OUTGOING_MESSAGE | Identity, session/conversation IDs, stable DOM ID, author and text |
| Browser → backend | CHAT_IDENTITY_CHANGED, SESSION_ERROR | Identity, session and reason, used to fail closed |
| Backend → browser | START_SESSION, PAUSE_SESSION, RESUME_SESSION, STOP_SESSION | Identity, session/conversation IDs, transition revision and command ID |
| Backend → browser | UPDATE_SCENARIO, UPDATE_INSTRUCTIONS, CHANGE_PERSONALITY, UPDATE_RESPONSE_DELAY | Identity and revision. The updated instruction stays on the backend |
| Backend → browser | REQUEST_TRANSCRIPT | Requests a fresh bounded snapshot from the same Chrome document |
| Backend → browser | EMERGENCY_STOP, SYNC_CONTROL | Global latch and control revision |
| Backend → browser | OFFER_SEND | Identity, revision and pending message ID |
| Browser → backend | CLAIM_SEND | Offer identity, revision, pending message ID and currently observed message IDs |
| Backend → browser | COMMIT_SEND | Identity, revision, message ID, validated customer text and absolute expiry |
| Browser → backend | MESSAGE_SENT, MESSAGE_SEND_FAILED | Offer identity, revision, outbound DOM message or failure reason |
| Backend → browser | ACK, NACK | Matching event ID and optional result or error |

Browser identity contains tab ID, window ID, Chrome document ID, QA origin, chat ID and adapter name. Each browser event has an `event_id`; actual chat message deduplication also uses its stable DOM ID. `OFFER_SEND` may recur until claimed. A claim changes the durable pending record from queued to claimed exactly once. A late or duplicate commit cannot re-click the composer. The admin's session state transitions and disconnects are recorded in `session_events`. The backend transcript endpoint reads persistent messages, with a bounded recent snapshot supplied by browser discovery.
