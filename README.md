# AI Customer Simulator

A FastAPI service, Next.js dashboard, and Chrome Manifest V3 extension for authorized customer-support QA. Describe a situation in ordinary language, run up to four chats by default, watch the conversations live, and export transcripts and AI-labeled evaluations.

## Start here

- [Deploy on Railway with MongoDB Atlas](docs/DEPLOYMENT.md)
- [Connect your support chat or use the included mock](docs/CHAT_ADAPTER.md)
- [Review the technical architecture and MongoDB indexes](docs/ARCHITECTURE.md)
- [HTTP and WebSocket contracts](docs/API.md)
- [Validation and release status](docs/VALIDATION.md)

## Local development

Use Python 3.12 and Node 24. The backend needs a MongoDB replica-set URI, which can point at an Atlas development database. The only storage engine for application data is MongoDB.

1. In `backend/`, install `requirements.txt` and copy `.env.example` to `.env`. Configure an admin, Fernet key, and MongoDB URI. For a local dashboard set `LOCAL_DEV=true`, `DASHBOARD_ORIGIN=http://127.0.0.1:3000`, and `ALLOWED_QA_ORIGINS=http://127.0.0.1:3000`. The extension ID can be left empty for localhost testing.
2. From `backend/`, run `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --ws-max-size 1048576 --no-access-log`.
3. In `dashboard/`, run `npm ci`. Copy `.env.example` to `.env.local`, set `BACKEND_INTERNAL_URL=http://127.0.0.1:8000` and `QA_MOCK_ENABLED=true`, then run `npm run dev -- --hostname 127.0.0.1`.
4. Sign in at `http://127.0.0.1:3000`. Add a provider, install and pair `extension/`, and open `/qa/window-1` through `/qa/window-4` in separate Chrome windows.
5. Save a scenario and launch against the open chats. Use **Reply as support** in each mock window. The dashboard can pause, resume, take over, review sensitive drafts, and export transcript data.

For automated local tests, install `backend/requirements-test.txt` and run `npm ci` in `extension/`. Run `infrastructure/scripts/test-local.sh` with the path to `mongod` if it is absent from PATH. The script creates a temporary local replica set and cleans it up after the test. Set `SIMULATOR_CHROME_BIN` to the Chrome for Testing executable and build the dashboard before running the full native Chrome test. Provider responses in automated tests come from an HTTP test transport. Add actual provider credentials through the dashboard for a live provider test.
