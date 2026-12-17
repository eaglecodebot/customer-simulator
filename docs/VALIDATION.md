# Validation and release status

| Check | Result |
| --- | --- |
| Next.js production build and TypeScript compilation | Passed |
| FastAPI and PyMongo tests using a disposable MongoDB 7 replica set | Passed |
| Dashboard HTTP proxy with production Next.js, admin cookie, same-origin write checks, SSE and mock HTML | Passed |
| Four independent conversations over authenticated WebSockets, with quota fallback, context continuity, wrong-window rejection, duplicate events, reconnect and emergency stop | Passed using simulated Chrome device clients and a provider HTTP test transport |
| Human approval, ambiguous delivery review, bounded retry, shared quota and API key encryption | Passed |
| Extension DOM and protocol tests, including pre-send identity, manual composer protection, cancellation, receipt verification, virtualized history and idempotency | 10 passed |
| Native Chrome MV3 installation and four physical Chrome-window test | Browser launch blocked in this execution environment. Chrome for Testing could not open the required local process-singleton socket. The native test is included for rerun on a machine that can launch Chrome. |
| Existing first-party support website | The adapter was developed against the supplied QA page. The existing chat's source and live QA environment were unavailable, so site-specific wiring and acceptance remain pending. |
| Railway, MongoDB Atlas and real AI providers | Deployment and connection checks remain pending. The Railway Dockerfiles and deployment guide are included. Provider tests exercised the Gemini and Groq formats with simulated HTTP responses. |
| Response-time targets | Not benchmarked against live providers or real browsers. |

The four-window release acceptance consists of loading the extension on Windows, pairing one device, assigning four distinct scenarios to four QA windows, verifying that every reply and receipt lands in its own conversation, and checking stop and reconnect on the deployed stack. Run **Test** for each configured provider before starting a live QA conversation.
