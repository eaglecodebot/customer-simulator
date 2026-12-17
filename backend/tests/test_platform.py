import asyncio
import json
import os
import socket
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
import uvicorn
import websockets
from cryptography.fernet import Fernet
from pymongo import AsyncMongoClient

from app.config import Settings
from app.main import create_app
from app.providers import endpoint

pytestmark = pytest.mark.asyncio
ORIGIN = "http://127.0.0.1:34113"
EXTENSION = "chrome-extension://" + "a" * 32
QA = "http://127.0.0.1:34113"
PASSWORD = "test-only-mock-admin-2026"
PROJECT = Path(__file__).resolve().parents[2]


def identifier():
    return uuid4().hex


class StubAI:
    def __init__(self):
        self.calls = []
        self.primary_status = 429
        self.primary_headers = {"retry-after": "120"}
        self.transient_attempts = 0

    def __call__(self, request):
        body = json.loads(request.content)
        gemini = "googleapis.com" in request.url.host
        prompt = body["systemInstruction"]["parts"][0]["text"] if gemini else body["messages"][0]["content"]
        context = body["contents"][0]["parts"][0]["text"] if gemini else body["messages"][1]["content"]
        self.calls.append({"provider": "gemini" if gemini else "groq", "context": context, "prompt": prompt})
        if gemini and self.transient_attempts:
            self.transient_attempts -= 1
            return httpx.Response(503)
        if gemini and self.primary_status != 200:
            return httpx.Response(self.primary_status, headers=self.primary_headers, json={"error": "server detail must stay private"})
        if context == "Connection test.":
            data = "OK"
        elif "human to review and send" in prompt:
            data = json.dumps({"reply": "Could you tell me which details you need to check my request?"})
        elif "Review an authorized" in prompt:
            from app.schemas import METRICS
            data = json.dumps({"scores": dict.fromkeys(METRICS, 4), "strengths": ["Support explained the steps in #1."],
                               "weaknesses": [], "missed_opportunities": [], "coaching_suggestions": [],
                               "evaluation_summary": "AI assessment based on the test transcript."})
        else:
            parsed = json.loads(context)
            scenario = parsed["scenario"]["name"]
            support = [row for row in parsed["transcript"] if row["sender"] == "support"]
            newest = support[-1] if support else {"text": "opening", "sequence": None}
            response = f"{scenario}: {newest['text']}"
            sensitive = scenario == "Approval"
            if sensitive:
                response = "Please cancel my QA subscription."
            data = json.dumps({
                "reply": response, "objective": scenario, "requires_approval": sensitive,
                "resolution": "resolved" if "Export now works" in newest["text"] else "open",
                "evidence_sequence": newest["sequence"], "evidence_quote": newest["text"] if "Export now works" in newest["text"] else "",
            })
        if gemini:
            return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": data}]}}],
                                             "usageMetadata": {"promptTokenCount": 30, "candidatesTokenCount": 20}})
        return httpx.Response(200, json={"choices": [{"message": {"content": data}}],
                                         "usage": {"prompt_tokens": 30, "completion_tokens": 20}})


@pytest_asyncio.fixture
async def platform():
    uri = os.getenv("TEST_MONGODB_URI")
    if not uri:
        pytest.skip("Set TEST_MONGODB_URI to a disposable MongoDB replica set")
    settings = Settings(
        mongodb_uri=uri, mongodb_database="simtest_" + identifier(), encryption_key=Fernet.generate_key().decode(),
        dashboard_origin=ORIGIN, allowed_qa_origins=QA + ",https://staging.example.test", admin_email="admin@example.test",
        admin_password=PASSWORD, local_dev=True,
    )
    accounts = StubAI()
    app = create_app(settings, httpx.MockTransport(accounts))
    port_socket = socket.socket()
    port_socket.bind(("127.0.0.1", 0))
    port_socket.listen(64)
    port = port_socket.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", ws_max_size=1048576))
    task = asyncio.create_task(server.serve(sockets=[port_socket]))
    try:
        async with asyncio.timeout(15):
            while not server.started:
                if task.done():
                    await task
                    pytest.fail("API startup failed")
                await asyncio.sleep(0.04)
        async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=25) as client:
            yield app, client, port, accounts
    finally:
        server.should_exit = True
        try:
            await asyncio.wait_for(task, 10)
        finally:
            port_socket.close()
            async with AsyncMongoClient(uri) as cleanup:
                await cleanup.drop_database(settings.mongodb_database)


async def do(client, method, path, body=None, *, origin=ORIGIN, status=200):
    response = await client.request(method, "/v1" + path, json=body, headers={"Origin": origin})
    assert response.status_code == status, (path, response.status_code, response.text)
    return response


async def sign_in(client):
    await do(client, "POST", "/auth/login", {"email": "admin@example.test", "password": PASSWORD})


def provider(kind, name, priority, *, key="mock-private-provider-secret", rpd_limit=500, quota_group="project"):
    return {
        "provider_name": name, "provider_type": kind, "api_key": key, "model_id": "fixture-model",
        "quota_group": quota_group, "priority": priority, "tpm_limit": 1000000, "rpd_limit": rpd_limit, "retries": 0,
    }


async def setup_providers(client):
    first = (await do(client, "POST", "/providers", provider("gemini", "First", 1), status=201)).json()
    backup = (await do(client, "POST", "/providers", provider("groq", "Fallback", 10), status=201)).json()
    return first, backup


async def scenario(client, name="QA flow", **extra):
    return (await do(client, "POST", "/scenarios", {
        "name": name, "natural_language_instruction": "Ask how the test export works.",
        "response_delay": 0, **extra,
    }, status=201)).json()["scenario_id"]


async def pair(client):
    code = (await do(client, "POST", "/devices/pair-code")).json()["code"]
    request = {"code": code, "installation_id": "installation-" + identifier(), "label": "Test Chrome"}
    result = (await do(client, "POST", "/device/pair", request, origin=EXTENSION)).json()
    await do(client, "POST", "/device/pair", request, origin=EXTENSION, status=401)
    return result


@asynccontextmanager
async def connect_device(port, credentials):
    async with websockets.connect(f"ws://127.0.0.1:{port}/v1/device/ws", origin=EXTENSION, proxy=None) as ws:
        await ws.send(json.dumps({"type": "AUTH", **credentials}))
        message = json.loads(await ws.recv())
        assert message["type"] == "DEVICE_CONNECTED", message
        yield ws


async def receive(ws, predicate, timeout=9):
    async with asyncio.timeout(timeout):
        while True:
            packet = json.loads(await ws.recv())
            if predicate(packet):
                return packet


def identity(n):
    return {"tab_id": n + 1, "window_id": 100 + n, "document_id": f"document-{n}", "chat_id": f"qa-{n}",
            "origin": QA, "adapter": "first-party-v1"}


def make_packet(kind, target, **fields):
    return {"type": kind, "event_id": identifier(), "identity": target, **fields}


async def send_event(socket, packet):
    await socket.send(json.dumps(packet))
    return await receive(socket, lambda item: item.get("event_id") == packet["event_id"])


async def discover(socket, target):
    return (await send_event(socket, make_packet("SESSION_DISCOVERED", target)))["result"]["session_id"]


async def activate(client, selected, assignment):
    return (await do(client, "POST", f"/sessions/{selected}/action",
                     {"action": "start", "scenario_id": assignment})).json()


async def offer(socket):
    return await receive(socket, lambda item: item["type"] == "OFFER_SEND")


def binding(packet):
    return {key: packet[key] for key in ("session_id", "conversation_id", "message_id", "revision")}


async def claim(socket, proposal, target=None, observed=None):
    await socket.send(json.dumps(make_packet("CLAIM_SEND", target or proposal["identity"],
                                            **binding(proposal), observed=observed or [])))


async def receipt(socket, commit, sent_id):
    return await send_event(socket, make_packet("MESSAGE_SENT", commit["identity"], **binding(commit), line={
        "dom_id": sent_id, "sender": "customer", "text": commit["text"],
    }))


async def eventually(operation, condition, timeout=10):
    async with asyncio.timeout(timeout):
        while True:
            result = await operation()
            if condition(result):
                return result
            await asyncio.sleep(0.08)


async def test_attended_draft_returns_text_without_starting_session(platform):
    app, client, _, accounts = platform
    blank_id = "f" * 32
    body = {"stage": "agent", "support_message": "How may I help?", "customer_notes": "The user wants to check eligibility."}
    await do(client, "POST", f"/scenarios/{blank_id}/attended-draft", body, status=401)
    await sign_in(client)
    accounts.primary_status = 200
    await setup_providers(client)
    selected = await scenario(client, "Review-only draft", known_facts=["The customer used their own account."])
    path = f"/scenarios/{selected}/attended-draft"
    await do(client, "POST", path, body, origin="https://another.example.test", status=403)
    await do(client, "POST", path, body | {"support_message": "   "}, status=422)
    await do(client, "POST", f"/scenarios/{blank_id}/attended-draft", body, status=404)
    response = await do(client, "POST", path, body)
    assert response.json() == {"reply": "Could you tell me which details you need to check my request?"}
    request = json.loads(accounts.calls[-1]["context"])
    assert request["stage"] == "agent" and request["support_message"] == body["support_message"]
    assert request["scenario"]["known_facts"] == ["The customer used their own account."]
    assert await app.state.db.browser_sessions.count_documents({}) == 0
    assert await app.state.db.conversation_messages.count_documents({}) == 0
    assert await app.state.db.api_usage.count_documents({"purpose": "attended_draft", "status": "ok"}) == 1


async def test_automatic_intake_waits_for_sandbox_agent(platform):
    app, client, port, accounts = platform
    await sign_in(client)
    accounts.primary_status = 200
    await setup_providers(client)
    selected = await scenario(client, "Approval", desired_outcome="Request a simulated refund.")
    chat_id = "sandbox-window-1"
    prefix = f"sandbox-intake:{chat_id}:"
    purchase = {"dom_id": prefix + "purchase", "sender": "support", "text": "How did you purchase the test plan?"}
    async with connect_device(port, await pair(client)) as ws:
        target = identity(1) | {"chat_id": chat_id}
        discovered = await send_event(ws, make_packet("SESSION_DISCOVERED", target, snapshot=[purchase]))
        session_id = discovered["result"]["session_id"]
        run = await activate(client, session_id, selected)

        async def incoming(marker, text):
            packet = make_packet("INCOMING_MESSAGE", target, session_id=session_id, conversation_id=run["conversation_id"],
                                 line={"dom_id": prefix + marker, "sender": "support", "text": text})
            assert (await send_event(ws, packet))["type"] == "ACK"

        steps = [
            ("Online", "support", "Describe what you need."),
            ("Connect me to a support representative", "category", "What category?"),
            ("Premium", "issue", "What happened?"),
            ("Sandbox issue: Request a simulated refund.", "waiting", "We are waiting for a mock agent."),
        ]
        for number, (expected, marker, prompt) in enumerate(steps):
            proposal = await offer(ws)
            await claim(ws, proposal)
            commit = await receive(ws, lambda frame: frame["type"] == "COMMIT_SEND")
            assert commit["text"] == expected
            assert (await receipt(ws, commit, f"intake-reply-{number}"))["type"] == "ACK"
            await incoming(marker, prompt)

        with pytest.raises(TimeoutError):
            await receive(ws, lambda frame: frame["type"] == "OFFER_SEND", timeout=0.6)
        assert accounts.calls == []
        await incoming("agent", "The mock support agent has joined.")
        proposal = await offer(ws)
        await claim(ws, proposal)
        commit = await receive(ws, lambda frame: frame["type"] == "COMMIT_SEND")
        assert commit["text"] == "Please cancel my QA subscription."
        assert len(accounts.calls) == 1
        await receipt(ws, commit, "sandbox-reply")
        assert await app.state.db.conversation_messages.count_documents({
            "conversation_id": run["conversation_id"], "delivery_status": "sent",
        }) == 5


async def test_reserved_sandbox_markers_do_not_enable_automatic_actions_on_other_origins(platform):
    app, client, port, accounts = platform
    await sign_in(client)
    accounts.primary_status = 200
    await setup_providers(client)
    selected = await scenario(client, "Approval", desired_outcome="Request a simulated refund.")
    async with connect_device(port, await pair(client)) as ws:
        target = identity(2) | {"chat_id": "sandbox-lookalike", "origin": "https://staging.example.test"}
        reply = await send_event(ws, make_packet("SESSION_DISCOVERED", target, snapshot=[{
            "dom_id": "sandbox-intake:sandbox-lookalike:purchase", "sender": "support", "text": "Purchase question",
        }]))
        run = await activate(client, reply["result"]["session_id"], selected)
        message = await eventually(
            lambda: app.state.db.conversation_messages.find_one({
                "conversation_id": run["conversation_id"], "sender": "customer",
            }),
            bool,
        )
        assert message["delivery_status"] == "approval"
        assert len(accounts.calls) == 1
        with pytest.raises(TimeoutError):
            await receive(ws, lambda frame: frame["type"] == "OFFER_SEND", timeout=0.6)


async def test_authentication_keys_usage_model_and_quota(platform):
    app, client, _, accounts = platform
    await do(client, "GET", "/overview", status=401)
    await do(client, "POST", "/auth/login", {"email": "admin@example.test", "password": "wrong"}, status=401)
    await do(client, "POST", "/auth/login", {"email": "admin@example.test", "password": PASSWORD},
             origin="http://evil.example.test", status=403)
    await sign_in(client)
    response = await do(client, "POST", "/providers", provider("gemini", "Credential", 1, rpd_limit=1), status=201)
    candidate = response.json()
    provider_id = candidate["provider_id"]
    assert "encrypted_api_key" not in candidate and "mock-private" not in response.text
    stored = await app.state.db.api_providers.find_one({"provider_id": provider_id})
    assert stored["encrypted_api_key"] != "mock-private-provider-secret"
    assert Fernet(app.state.settings.encryption_key.get_secret_value().encode()).decrypt(
        stored["encrypted_api_key"].encode(),
    ) == b"mock-private-provider-secret"
    assert (await app.state.db.users.find_one({}))["password_hash"].startswith("$argon2id$")
    await do(client, "PUT", "/models", {"provider_id": provider_id, "model_id": "fixture-model", "enabled": True})
    accounts.primary_status = 200
    await do(client, "POST", f"/providers/{provider_id}/test")
    await do(client, "POST", f"/providers/{provider_id}/test", status=429)
    other = (await do(client, "POST", "/providers", provider("gemini", "Same quota", 2), status=201)).json()
    await do(client, "POST", f"/providers/{other['provider_id']}/test", status=429)
    usage = (await do(client, "GET", f"/providers/{provider_id}/usage")).json()
    assert usage[0]["input_tokens"] == 30
    await do(client, "PUT", f"/providers/{provider_id}", {
        **provider("gemini", "Updated", 1, rpd_limit=5), "api_key": None,
    })
    assert (await app.state.db.api_providers.find_one({"provider_id": provider_id}))["encrypted_api_key"] == stored["encrypted_api_key"]
    await do(client, "DELETE", f"/providers/{provider_id}")
    assert await app.state.db.model_configs.count_documents({"provider_id": provider_id}) == 0
    await do(client, "POST", "/auth/logout")
    await do(client, "GET", "/overview", status=401)


async def test_four_sessions_fallback_wrong_window_receipts_reconnect_and_emergency(platform):
    app, client, port, accounts = platform
    await sign_in(client)
    original, backup = await setup_providers(client)
    assignments = [await scenario(client, f"Isolated {index}") for index in range(4)]
    credentials = await pair(client)
    async with connect_device(port, credentials) as ws:
        sessions = [await discover(ws, identity(index)) for index in range(5)]
        current = [await activate(client, selected, assigned) for selected, assigned in zip(sessions, assignments)]
        await do(client, "POST", f"/sessions/{sessions[4]}/action", {"action": "start", "scenario_id": assignments[0]}, status=409)
        proposals = {}
        while len(proposals) < 4:
            proposal = await offer(ws)
            proposals[proposal["session_id"]] = proposal
        wrong = make_packet("CLAIM_SEND", identity(4), **binding(proposals[sessions[0]]))
        assert (await send_event(ws, wrong))["type"] == "NACK"
        for proposal in proposals.values():
            await claim(ws, proposal)
        commits = [await receive(ws, lambda item: item["type"] == "COMMIT_SEND") for _ in range(4)]
        for commit in commits:
            index = sessions.index(commit["session_id"])
            assert f"Isolated {index}:" in commit["text"]
            assert commit["identity"] == identity(index)
            assert (await receipt(ws, commit, f"sent-{index}"))["type"] == "ACK"
            assert (await receipt(ws, commit, f"sent-{index}"))["type"] == "ACK"
        assert await app.state.db.conversation_messages.count_documents({"delivery_status": "sent"}) == 4
        assert await app.state.db.conversation_messages.count_documents({"delivery_status": "queued"}) == 0
        first = current[0]
        input_event = make_packet("INCOMING_MESSAGE", identity(0), session_id=sessions[0],
                                  conversation_id=first["conversation_id"], line={
                                      "dom_id": "support-message", "sender": "support", "text": "Export now works in QA.",
                                  })
        assert (await send_event(ws, input_event))["type"] == "ACK"
        assert (await send_event(ws, input_event))["type"] == "ACK"
        new = await receive(ws, lambda item: item["type"] == "OFFER_SEND" and item["session_id"] == sessions[0])
        assert new["message_id"] != proposals[sessions[0]]["message_id"]
        await do(client, "POST", "/settings/emergency/stop")
        await receive(ws, lambda item: item["type"] == "EMERGENCY_STOP")
        await claim(ws, new)
        with pytest.raises(TimeoutError):
            await receive(ws, lambda item: item["type"] == "COMMIT_SEND", 0.5)
        await do(client, "POST", "/settings/emergency/reset")
        await do(client, "POST", f"/sessions/{sessions[0]}/action", {"action": "resume"})
        resumed = await receive(ws, lambda item: item["type"] == "OFFER_SEND" and item["session_id"] == sessions[0])
        assert resumed["message_id"] == new["message_id"]
        await claim(ws, resumed, observed=["sent-0", "support-message"])
        commit = await receive(ws, lambda item: item["type"] == "COMMIT_SEND")
        assert "Export now works" in commit["text"]
        await receipt(ws, commit, "closing-message")
        assert await app.state.db.conversation_messages.count_documents({"dom_id": "support-message"}) == 1
        assert await app.state.db.api_usage.count_documents({"provider_id": original["provider_id"], "rate_limit_events": 1}) >= 1
        assert await app.state.db.api_usage.count_documents({"provider_id": backup["provider_id"], "fallback_events": 1}) >= 4
        continuation = [json.loads(call["context"]) for call in accounts.calls
                        if "Export now works" in call["context"] and call["provider"] == "groq"]
        assert any(any("Isolated 0:" in line["text"] for line in attempt["transcript"]) for attempt in continuation)
        assert all("Isolated 1:" not in json.dumps(attempt) for attempt in continuation)
        await do(client, "POST", f"/sessions/{sessions[1]}/action", {"action": "resume"})
    await eventually(lambda: app.state.db.browser_sessions.find_one({"session_id": sessions[1]}),
                     lambda row: row["status"] == "paused" and not row["available"])
    async with connect_device(port, credentials) as ws:
        assert await discover(ws, identity(1)) == sessions[1]
        with pytest.raises(TimeoutError):
            await receive(ws, lambda item: item["type"] in {"OFFER_SEND", "COMMIT_SEND"}, 0.55)
        await do(client, "POST", f"/sessions/{sessions[1]}/action", {"action": "resume"})
        with pytest.raises(TimeoutError):
            await receive(ws, lambda item: item["type"] == "OFFER_SEND", 0.55)
    await eventually(lambda: app.state.db.conversations.find_one({"conversation_id": first["conversation_id"]}),
                     lambda item: item["status"] == "completed" and item["evaluation_status"] == "ready")
    exported = (await do(client, "GET", f"/conversations/{first['conversation_id']}/export/json")).json()
    assert exported["evaluation"]["generated_by_ai"] is True
    assert exported["conversation"]["resolution_status"] == "resolved"
    csv = await do(client, "GET", f"/conversations/{first['conversation_id']}/export/csv")
    assert "Export now works" in csv.text
    assert (await do(client, "GET", "/analytics")).json()["average"] == 4


async def test_approval_uncertain_and_changed_chat_never_resend(platform):
    app, client, port, accounts = platform
    accounts.primary_status = 200
    await sign_in(client)
    await setup_providers(client)
    selected = await scenario(client, "Approval", natural_language_instruction="Ask to cancel a subscription for the QA account.")
    async with connect_device(port, await pair(client)) as ws:
        target = identity(0)
        session_id = await discover(ws, target)
        run = await activate(client, session_id, selected)
        pending = await eventually(
            lambda: app.state.db.conversation_messages.find_one({"conversation_id": run["conversation_id"]}),
            lambda row: row and row["delivery_status"] == "approval",
        )
        with pytest.raises(TimeoutError):
            await receive(ws, lambda item: item["type"] == "OFFER_SEND", 0.4)
        await do(client, "POST", f"/sessions/{session_id}/drafts/{pending['message_id']}", {"approve": True})
        proposal = await offer(ws)
        await claim(ws, proposal)
        commit = await receive(ws, lambda item: item["type"] == "COMMIT_SEND")
        await send_event(ws, make_packet("MESSAGE_SEND_FAILED", target, **binding(commit), reason="DOM receipt missing"))
        await do(client, "POST", f"/sessions/{session_id}/action", {"action": "resume"}, status=409)
        await do(client, "POST", f"/sessions/{session_id}/drafts/{pending['message_id']}", {"approve": False})
        await do(client, "POST", f"/sessions/{session_id}/action", {"action": "resume"})
        with pytest.raises(TimeoutError):
            await receive(ws, lambda item: item["type"] == "OFFER_SEND", 0.55)
        replacement = target | {"chat_id": "different-chat"}
        assert await discover(ws, replacement) != session_id
        state = await app.state.db.browser_sessions.find_one({"session_id": session_id})
        assert state["status"] == "paused" and not state["available"]
        assert (await app.state.db.conversation_messages.find_one({"message_id": pending["message_id"]}))["delivery_status"] == "superseded"


async def test_router_transient_retry_and_invalid_request_labels(platform):
    app, client, _, accounts = platform
    from app.schemas import Draft

    await sign_in(client)
    primary = (await do(client, "POST", "/providers", {
        **provider("gemini", "Primary", 1), "retries": 1,
    }, status=201)).json()
    accounts.primary_status = 200
    accounts.transient_attempts = 1
    result = await app.state.runtime.router.generate(
        "customer flow", json.dumps({"scenario": {"name": "Retry"}, "transcript": []}), Draft, identifier(),
    )
    assert result.value.reply.startswith("Retry:")
    assert len(accounts.calls) == 2
    for code, category in [(400, "invalid_request"), (401, "authentication")]:
        accounts.primary_status = code
        await do(client, "POST", f"/providers/{primary['provider_id']}/test", status=422)
        assert (await app.state.db.api_providers.find_one({"provider_id": primary["provider_id"]}))["last_error"] == category
    assert len(accounts.calls) == 4
    for address in ("https://127.0.0.1/v1", "http://allow.example/v1", "https://allow.example:443/v1",
                    "https://allow.example/v1?key=secret", "https://allow.example/v1/../private"):
        with pytest.raises(ValueError):
            endpoint("compatible", address, {"allow.example"})
