import asyncio
import os

import httpx
import pytest

from test_platform import ORIGIN, PASSWORD, PROJECT, eventually, platform

pytestmark = pytest.mark.asyncio


async def test_dashboard_proxy_login_realtime_and_first_party_markup(platform):
    _, _, port, _ = platform
    if not (PROJECT / "dashboard/.next/BUILD_ID").exists():
        pytest.skip("Build the dashboard with npm run build")
    dashboard = await asyncio.create_subprocess_exec(
        "node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "34113",
        cwd=PROJECT / "dashboard",
        env=os.environ | {"BACKEND_INTERNAL_URL": f"http://127.0.0.1:{port}", "QA_MOCK_ENABLED": "true"},
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with httpx.AsyncClient(base_url=ORIGIN, trust_env=False, timeout=5) as client:
            async def health():
                try:
                    return (await client.get("/health")).is_success
                except httpx.HTTPError:
                    return False

            await eventually(health, bool)
            assert (await client.get("/api/overview")).status_code == 401
            data = {"email": "admin@example.test", "password": PASSWORD}
            assert (await client.post("/api/auth/login", json=data, headers={"Origin": "https://wrong.example"})).status_code == 403
            login = await client.post("/api/auth/login", json=data, headers={"Origin": ORIGIN})
            assert login.is_success
            assert "HttpOnly" in login.headers["Set-Cookie"]
            assert (await client.get("/api/overview")).json()["connected_devices"] == 0
            assert (await client.get("/api/device/pair")).status_code == 404
            async with client.stream("GET", "/api/events") as stream:
                assert stream.status_code == 200
                assert await anext(stream.aiter_lines()) == "event: update"
            html = (await client.get("/qa/first-party-test")).text
            for mark in ("data-qa-authorized", "data-qa-conversation-id", "data-qa-message-id",
                         "data-qa-sender", "data-qa-input", "data-qa-send"):
                assert mark in html
            sandbox = await client.get("/qa/sandbox-window-1")
            assert sandbox.is_success
            assert "sandbox-intake:sandbox-window-1:purchase" in sandbox.text
            assert "Sandbox intake chat" in sandbox.text
            assert (await client.post("/api/auth/logout", headers={"Origin": ORIGIN})).is_success
            assert (await client.get("/api/auth/me")).status_code == 401
    finally:
        if dashboard.returncode is None:
            dashboard.terminate()
            try:
                await asyncio.wait_for(dashboard.wait(), 6)
            except TimeoutError:
                dashboard.kill()
                await dashboard.wait()
