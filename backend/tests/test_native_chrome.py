import asyncio
import json
import os
import shutil
from collections import defaultdict

import httpx
import pytest
from fastapi import Request

from test_platform import (ORIGIN, PROJECT, PASSWORD, do, eventually, platform,
                           scenario, setup_providers, sign_in)

pytestmark = [pytest.mark.asyncio, pytest.mark.native_chrome]


async def test_real_chrome_four_small_existing_windows(platform, tmp_path):
    app, api, port, accounts = platform
    chrome = os.getenv("SIMULATOR_CHROME_BIN")
    if not chrome:
        pytest.skip("Set SIMULATOR_CHROME_BIN to Chrome for Testing and build the dashboard")
    if not (PROJECT / "dashboard/.next/BUILD_ID").exists():
        pytest.fail("Build the dashboard before running native Chrome tests")
    await sign_in(api)
    await setup_providers(api)
    reports = defaultdict(list)
    control = {"action": ""}

    @app.get("/__native/command")
    async def command():
        return control

    @app.post("/__native/report")
    async def report(request: Request):
        detail = await request.json()
        reports[detail["stage"]].append(detail)
        return {"ok": True}

    backend = f"http://127.0.0.1:{port}"
    code = (await do(api, "POST", "/devices/pair-code")).json()["code"]
    extension = tmp_path / "extension"
    shutil.copytree(PROJECT / "extension", extension, ignore=shutil.ignore_patterns("tests"))
    manifest = extension / "manifest.json"
    contents = json.loads(manifest.read_text())
    contents["host_permissions"] = ["http://127.0.0.1/*"]
    manifest.write_text(json.dumps(contents))
    test = (PROJECT / "extension/tests/native-harness.js").read_text().replace("/* NATIVE_TEST_CONFIG */ null", json.dumps({
        "backend": backend, "origin": ORIGIN, "code": code,
    }))
    with (extension / "src/worker.js").open("a") as writer:
        writer.write("\n" + test)
    dashboard_log = (tmp_path / "dashboard.log").open("w+")
    chrome_log = (tmp_path / "chrome.log").open("w+")
    dashboard = await asyncio.create_subprocess_exec(
        "node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "34113",
        cwd=PROJECT / "dashboard", env=os.environ | {"BACKEND_INTERNAL_URL": backend, "QA_MOCK_ENABLED": "true"},
        stdout=dashboard_log, stderr=dashboard_log,
    )
    browser = None
    async with httpx.AsyncClient(base_url=ORIGIN, trust_env=False, timeout=5) as dashboard_client:
        async def dashboard_ready():
            try:
                return (await dashboard_client.get("/health")).is_success
            except httpx.HTTPError:
                return False

        try:
            await eventually(dashboard_ready, bool)
            login = await dashboard_client.post("/api/auth/login", headers={"Origin": ORIGIN}, json={
                "email": "admin@example.test", "password": PASSWORD,
            })
            assert login.status_code == 200, login.text
            assert "HttpOnly" in login.headers["set-cookie"]
            async with dashboard_client.stream("GET", "/api/events") as response:
                assert response.status_code == 200
                assert await anext(response.aiter_lines()) == "event: update"
            browser = await asyncio.create_subprocess_exec(
                chrome, "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
                "--disable-background-networking", "--no-proxy-server", "--no-first-run", "--enable-logging=stderr",
                "--user-data-dir=" + str(tmp_path / "profile"), "--disable-extensions-except=" + str(extension),
                "--load-extension=" + str(extension), "about:blank", stdout=chrome_log, stderr=chrome_log,
            )

            async def native_state(stage):
                if reports["error"]:
                    pytest.fail(reports["error"][-1]["error"])
                if browser.returncode is not None:
                    pytest.fail("Chrome exited early")
                return reports[stage]

            for stage in ["windows", "paired"]:
                await eventually(lambda: native_state(stage), bool, timeout=35)
            windows = reports["windows"][-1]["windows"]
            assert len({window["windowId"] for window in windows}) == 4

            async def detected():
                return (await do(api, "GET", "/sessions")).json()

            tasks = await eventually(detected, lambda saved: len(saved) == 4 and all(row["available"] for row in saved), timeout=20)
            by_chat = {row["chat_id"]: row for row in tasks}
            assignments = {by_chat[f"native-{index}"]["session_id"]: await scenario(api, f"Browser case {index}") for index in range(4)}
            result = (await do(api, "POST", "/sessions/batch", {
                "action": "start", "mode": "individual", "assignments": assignments,
            })).json()
            assert all(row.get("status") == "active" for row in result), result

            async def sent():
                return await app.state.db.conversation_messages.count_documents({"delivery_status": "sent"})

            try:
                await eventually(sent, lambda total: total == 4, timeout=18)
            except TimeoutError:
                states = [(row["chat_id"], row["status"], row["reason"]) for row in await detected()]
                rows = [(row["delivery_status"], row.get("delivery_note")) async for row in app.state.db.conversation_messages.find()]
                pytest.fail(f"Initial Chrome sends did not finish. Sessions {states}. Messages {rows}")
            control["action"] = "reply"
            await eventually(lambda: native_state("support_reply"), bool)
            assert all(reports["support_reply"][-1]["results"]), reports
            await eventually(sent, lambda total: total == 8, timeout=18)
            control["action"] = "count"
            await eventually(lambda: native_state("dom_customer_messages"), bool)
            for index, lines in enumerate(reports["dom_customer_messages"][-1]["results"]):
                assert len(lines) == 2
                assert all(line.startswith(f"Browser case {index}:") for line in lines)
                assert f"window {index}" in lines[-1]
            assert await app.state.db.conversations.count_documents({"status": "completed", "resolution_status": "resolved"}) == 4

            # Start a fresh run on an existing tab and change the selected tab during its delay.
            target = by_chat["native-0"]["session_id"]
            delayed = await scenario(api, "Delayed test", response_delay=8)
            await do(api, "POST", f"/sessions/{target}/action", {"action": "start", "scenario_id": delayed})
            control["action"] = "switch"
            await eventually(lambda: native_state("switched"), bool)
            await eventually(lambda: app.state.db.browser_sessions.find_one({"session_id": target}),
                             lambda row: row["status"] == "paused" and not row["available"])
            control["action"] = "stop"
            await eventually(lambda: native_state("local_stop"), bool)
            assert await sent() == 8
        except BaseException:
            dashboard_log.seek(0)
            chrome_log.seek(0)
            print("Dashboard log tail:\n" + dashboard_log.read()[-1500:])
            print("Chrome log tail:\n" + chrome_log.read()[-2400:])
            print("Native test stages:", [*reports])
            raise
        finally:
            for process in [browser, dashboard]:
                if process is not None and process.returncode is None:
                    process.terminate()
                    try:
                        await asyncio.wait_for(process.wait(), 6)
                    except TimeoutError:
                        process.kill()
                        await process.wait()
            chrome_log.close()
            dashboard_log.close()
