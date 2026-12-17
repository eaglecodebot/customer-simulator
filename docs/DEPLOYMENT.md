# Deploy on Railway

## 1. Prepare the repository and Chrome extension

1. Extract the archive and push the contents of `customer-simulator/` to a private GitHub repository. Keep `.env` and API keys out of Git.
2. On Windows, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the extracted `extension` folder. Use Chrome 116 or later.
3. Copy the extension ID displayed on the Chrome Extensions page. Keep the extension in the same folder when updating through **Reload** so the configured ID stays consistent. If Chrome lists a different ID after moving or reinstalling it, update `EXTENSION_ID` and pair again.

## 2. Create the MongoDB Atlas database

1. Create an Atlas project and cluster, preferably in a region near your Railway services. Create a database user with `readWrite` on the single `customer_simulator` database and a strong generated password.
2. In the Atlas project's **Network Access**, allow the backend's outbound network addresses. Railway offers static outbound IPs on Pro. Allow the backend service's assigned IPs, then redeploy when enabling static egress. Where available, an Atlas private endpoint is another option with separately configured private connectivity. Railway private networking between its services does not itself connect to Atlas.
3. Copy the Atlas driver URI beginning with `mongodb+srv://`, fill in the database user's encoded credentials and set the database name in the environment. Preserve Atlas TLS verification. For a separate test, allow your own public IP temporarily or run the app health check from the Railway service.
4. Provision the service with permission to create application collections and indexes. Startup creates missing collections, validators and indexes, and seeds the administrator. Confirm successful initialization at `/health`.

## 3. Add the two services

Connect both services to the same GitHub repository and Railway environment. Configure these settings in Railway. Each service root contains its Dockerfile.

| Railway setting | Backend service `backend` | Dashboard service `dashboard` |
| --- | --- | --- |
| Root directory | `/backend` | `/dashboard` |
| Public domain | Generate a Railway HTTPS domain | Generate a Railway HTTPS domain |
| Target port | `8000` | `3000` |
| Health check path | `/health` | `/health` |
| Health check timeout | 120 seconds | 120 seconds |
| Restart policy | On failure | On failure |
| Replicas | 1 | 1 |

Use these backend variables. Replace values ending in your example domains. Generate a Fernet key using the command below and store it in Railway's Variables area.

```dotenv
PORT=8000
MONGODB_URI=mongodb+srv://REPLACE_WITH_ATLAS_URI
MONGODB_DATABASE=customer_simulator
MONGODB_MAX_POOL_SIZE=40
MONGODB_MIN_POOL_SIZE=0
ENCRYPTION_KEY=REPLACE_WITH_FERNET_KEY
ADMIN_EMAIL=REPLACE_WITH_ADMIN_EMAIL
ADMIN_PASSWORD=REPLACE_WITH_STRONG_PASSWORD
DASHBOARD_ORIGIN=https://your-dashboard.up.railway.app
EXTENSION_ID=REPLACE_WITH_CHROME_EXTENSION_ID
ALLOWED_QA_ORIGINS=https://your-qa-chat.example.com
ALLOWED_PROVIDER_HOSTS=
MAX_ACTIVE_SESSIONS=4
LOCAL_DEV=false
```

```shell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Set the dashboard variables below. Use the backend service's exact private DNS hostname and port.

```dotenv
PORT=3000
BACKEND_INTERNAL_URL=http://backend.railway.internal:8000
QA_MOCK_ENABLED=false
```

To try the supplied mock first, set `QA_MOCK_ENABLED=true` on the dashboard service and include the dashboard's HTTPS origin in `ALLOWED_QA_ORIGINS` on the backend. Open `/qa/window-1` through `/qa/window-4` on the dashboard in four Chrome windows. Each mock transcript is local to the loaded page and resets on reload. Use synthetic data.

## 4. Pair and run

1. Verify that both public `/health` URLs return `{"status":"ok"}`. Sign in to the dashboard.
2. In **API Manager**, add Gemini and enter the Flash-Lite model available in your Google AI Studio project, such as `gemini-3.5-flash-lite`. Choose **Test** for a billed connection check. Add Groq or an approved compatible provider with a model available for your key, then assign priorities. Lower numbers go first. Quota groups should match the real provider project or organization shared by those keys. Set per-token prices if you use the estimated daily USD budget.
3. In **System Settings**, generate a pairing code. Open the Chrome extension's settings, enter the public backend HTTPS origin, the authorized QA chat origin, and the code. Grant Chrome access to these hosts when prompted.
4. Open a QA chat in each Chrome window. Keep the chat tab selected within that window. In **Browser Sessions**, verify four distinct window IDs. Save a scenario in **Customer Simulator**, select the chats to run, and launch. For the mock, use **Reply as support** to continue each conversation.
5. In **Conversation Logs**, open the transcript to review drafts, resolve uncertain deliveries, export CSV or JSON, and inspect the AI evaluation. Test **Emergency stop** in the dashboard and the extension popup during a delayed reply, then clear the latch and resume deliberately.

Production wiring for your existing chat requires the markup in [CHAT_ADAPTER.md](CHAT_ADAPTER.md). The included mock uses that same implementation.

## 5. Maintain credentials and data

- `ADMIN_PASSWORD` seeds the admin on first start. To rotate it, put the service in maintenance, update the admin's Argon2id hash and timestamp in Atlas, delete that user's `credentials` documents with `kind: "admin"`, and update the Railway bootstrap variable. Coordinate this with a tested backup.
- Store the Fernet key in a separate secure backup. Changing it would make existing provider credentials unreadable. To rotate, stop the backend, re-encrypt every provider key with the replacement key in a controlled migration, update Railway, redeploy and test connectivity. Alternatively, delete and re-enter the keys with the replacement key during a controlled reset.
- Back up Atlas on the schedule supported by your tier. Set retention for authorized QA transcripts, exports, evaluations, and logs according to your policy. Delete expired conversations in the dashboard or automate a reviewed Mongo migration that deletes messages and evaluations together. Only temporary credentials and rate buckets expire automatically. Validate a restoration to a separate Atlas project.
- Before updating the schema, back up Atlas and test the upgrade against a separate database. Current schema version is recorded in `system_settings`. Changes to existing validators require an explicit migration using an appropriately privileged database user. Keep one backend worker/replica for this release.
- Rate limits and USD estimates measure requests made by this application. Use the provider console for actual usage, spending and the provider-specific billing/reset time. Vision is model metadata for this text-chat release.

## References

- [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles)
- [Railway private networking](https://docs.railway.com/networking/private-networking)
- [Railway static outbound IPs](https://docs.railway.com/networking/static-outbound-ips)
- [Atlas network allowlist](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
- [Gemini models](https://ai.google.dev/gemini-api/docs/models)
- [Groq model documentation](https://console.groq.com/docs/models)
