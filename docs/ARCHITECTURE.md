# Customer Simulator architecture

## Specification review

- Chrome MV3 service workers are interruptible. Require Chrome 116+, send a heartbeat every 15 seconds, reconnect with exponential jitter, replay acknowledged events safely, and pause on a lost connection. Background tabs can be frozen or discarded. Document, tab, window, conversation and adapter identities must match at send time.
- Eight broadly similar chat widget products would require separate work. The first adapter targets your own chat via explicit data hooks. First release handles exactly one top-level, same-document chat root. A cross-origin iframe, closed shadow root, unstable conversation ID or inaccessible composer needs a separate integration design. The tab size has no bearing on DOM extraction. Virtualized content is read only while mounted, with already observed history retained in MongoDB.
- Railway supports HTTP/1.1 WebSockets, with TLS at the public ingress. Deploy the Next.js dashboard and FastAPI independently. Use one FastAPI replica and worker initially because socket ownership and dispatch serialization are process-local. Multiple replicas require distributed device leases, worker fencing and cross-replica delivery before changing this setting. Restart disconnects devices and requires a deliberate Resume. Use service settings for new deployments, since Railway's legacy config-as-code format no longer supports new opt-ins.
- MongoDB Atlas is the only application database. Use replica-set transactions for event receipt, message, and session state where they must commit together. Messages live outside conversation metadata. Use UTC timestamps, bounded pages, stable keys and hashed bearer tokens. Group session documents by a compound device/tab/window/document/conversation identity.
- Gemini GenerateContent and Groq/OpenAI-compatible Chat Completions use distinct payload formats and configurable model IDs. Test a current model with the actual provider. Gemini project and Groq organization/model limits are not properties of a particular key. Explicit quota groups share local reservations and cooldowns. Configured UTC daily windows are conservative application budgets and are separate from service-side resets.
- Remote responses are untrusted. The model has no tools, credentials or browser access. Only structured drafts enter the outbox. Sensitive actions require human approval, and resolution requires a quoted support confirmation from the current transcript. Restrict custom provider hosts, TLS, credentials and DNS destinations. Keep authentication and provider secrets out of chat content.
- A browser click and a MongoDB transaction cannot commit atomically. Use a short-lived, server-validated claim and record the attempted message before the DOM action. An ambiguous send pauses and is never automatically repeated. A stop invalidates queued and future claims immediately at the backend; a local emergency stop also latches the browser. A click already executed or committed across a delayed network cannot be recalled.

## Topology

- Dashboard → same-origin Next.js API bridge → FastAPI over Railway private networking. The API owns admin authentication and authorization. The dashboard receives server-sent invalidation events and refreshes the relevant data.
- Chrome extension → public FastAPI WSS socket. A short-lived dashboard pairing code exchanges once for a revocable device credential over HTTPS. No page URLs or unrelated DOM content are uploaded.
- FastAPI → MongoDB Atlas via PyMongo Async. Independent workers process the latest unsatisfied turn for each active conversation. An outbox message is saved before dispatch. Authenticated device events update the outbox.
- FastAPI → Gemini / Groq / allowlisted OpenAI-compatible endpoints. Provider requests use bounded context plus structured persistent state; fallback preserves the same input. AI scoring uses a separate generation after the run ends.

## Repository

```text
backend/                  FastAPI application, PyMongo, provider router, workers
  app/                    routes, database schema, wire protocol and AI services
  tests/                  provider, authentication and multi-session integration tests
dashboard/                Next.js, TypeScript, Tailwind CSS and Lucide dashboard
  src/app/                dashboard, same-origin API bridge, health check and mock chat
extension/                Load unpacked Chrome MV3 extension
  src/                    socket worker, chat adapter/content script and options
  tests/                  browser-independent and native Chrome tests
infrastructure/scripts/   local MongoDB and application configuration helpers
docs/                     architecture, API, deployment and adapter contract
```

## MongoDB design

Documents use MongoDB ObjectIds internally and opaque app IDs in the API. Only small snapshots (scenario settings, provider configuration, and latest state) are embedded.

| Collection | Content | Indexes |
| --- | --- | --- |
| users | Email, Argon2id hash, role, status, timestamps | Unique email |
| api_providers | Display configuration, encrypted key, routing and health settings | Unique provider ID, enabled/priority |
| api_usage | Individual outbound attempt, token reservations/results, cost, errors, fallback, conversation | Unique attempt ID, provider/time, quota scope/time, conversation/time |
| model_configs | Provider model, capabilities, temperature, output limit, timeout | Unique config ID, provider/model |
| browser_devices | Installation ID, credential digest, online state, heartbeat | Unique device, unique installation, heartbeat |
| browser_sessions | Device/window/tab/document IDs, chat identity, conversation, status and generation fence | Unique session ID and identity, status/update time, device/status |
| customer_scenarios | Instruction, personality, known facts, objectives, limits, mode metadata | Unique scenario ID, created time |
| conversations | Scenario snapshot, structured memory, turn progress, outcome, evaluation state, lifecycle times | Unique conversation ID, session/start, scenario/start, resolution/start |
| conversation_messages | Sender, text, sequence, delivery, evidence, routing and idempotency | Unique message ID, conversation/idempotency, conversation/sequence, conversation/status/sequence, conversation/DOM ID |
| conversation_evaluations | AI scores, evidence and coaching recommendations | Unique conversation, created time |
| session_events | Audit and state changes, errors and browser receipts | Unique event ID, session/time, event type/time |
| system_settings | Emergency latch, revision and settings | Unique setting name |
| credentials | Hashed admin sessions and one-time device pairing codes | Unique digest, expiry TTL |
| request_limits | Fixed-window login/pair rate buckets | Expiry TTL |

## Run state and delivery

A session starts only when its configured device and chat are available. The latest support message establishes the input revision. Workers mark processed history by sequence number and only publish a draft if that revision and the generation fence still match. A human-authored outgoing message or a new support message preempts older work. The browser receives a non-committing offer for a persisted response, verifies the identity, then requests a short-lived commit. The browser checks identity and emergency state again and journals the attempt before dispatch. Delivery is confirmed from a distinct outbound DOM message with exact normalized text. New run IDs isolate restarts and make old commands invalid.

## Milestones

1. FastAPI, Next.js, PyMongo Async and deployable service layout.
2. Admin login, authorization, dashboard shell, system controls.
3. Provider/model management, encryption, tested connectivity and usage.
4. Shared quota reservation, bounded retries, cooldowns and fallback.
5. MV3 pairing, device registration, reconnect and heartbeat.
6. First-party DOM contract, mock chat and verified delivery.
7. Contextual drafting, structured memory, approvals and resolution evidence.
8. Four simultaneous runs, per-session lifecycle, global controls and emergency stop.
9. Transcript exports and AI-labeled performance analytics.
10. Automated local tests, first-party staging acceptance and Railway/Atlas smoke test.

## References

- [Chrome service-worker WebSockets](https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets)
- [Chrome extension permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions)
- [Railway edge specifications](https://docs.railway.com/networking/public-networking/specs-and-limits)
- [Railway configuration status](https://docs.railway.com/config-as-code)
- [PyMongo transactions](https://www.mongodb.com/docs/languages/python/pymongo-driver/current/crud/transactions/)
- [Atlas IP access lists](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
- [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Groq rate limits](https://console.groq.com/docs/rate-limits)
- [Groq OpenAI compatibility](https://console.groq.com/docs/openai)
