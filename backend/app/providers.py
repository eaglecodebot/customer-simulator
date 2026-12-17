import asyncio
import ipaddress
import json
import random
import socket
from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import quote, urlsplit

import httpx
from cryptography.fernet import InvalidToken
from pydantic import ValidationError

from .database import event, now, public, uid
from .security import cipher


DEFAULT_URLS = {
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
    "groq": "https://api.groq.com/openai/v1",
}


class ProviderError(Exception):
    def __init__(self, category, status=None, retry_after=0):
        super().__init__(category)
        self.category = category
        self.status = status
        self.retry_after = retry_after


@dataclass
class Result:
    value: object
    provider_id: str
    model_id: str
    token_usage: dict


def endpoint(kind, base_url, hosts):
    if kind in DEFAULT_URLS:
        return DEFAULT_URLS[kind]
    parsed = urlsplit(base_url)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.hostname not in hosts
            or parsed.netloc != parsed.hostname or parsed.query or parsed.fragment
            or any(part in {".", ".."} for part in parsed.path.split("/")) or "%" in parsed.path):
        raise ValueError("Use an approved HTTPS provider host and its API base path")
    return base_url.rstrip("/")


def view(doc):
    return public(doc, "encrypted_api_key", "quota_reset_after") | {"has_api_key": True}


def retry_delay(headers):
    header = headers.get("retry-after", "")
    try:
        return max(0, float(header))
    except ValueError:
        try:
            return max(0, (parsedate_to_datetime(header) - now()).total_seconds())
        except (ValueError, TypeError):
            return 0


class Router:
    def __init__(self, db, settings, transport=None):
        self.db = db
        self.settings = settings
        self.client = httpx.AsyncClient(
            follow_redirects=False, trust_env=False, transport=transport,
            limits=httpx.Limits(max_connections=24, max_keepalive_connections=12),
        )
        self.lock = asyncio.Lock()
        self.inflight = defaultdict(int)

    async def save(self, data, existing=None):
        if not data.api_key and not existing:
            raise ValueError("Enter an API key")
        address = endpoint(data.provider_type, data.base_url, self.settings.provider_hosts)
        if existing and not data.api_key and (
            existing["provider_type"] != data.provider_type or existing["base_url"] != address
        ):
            raise ValueError("Re-enter the API key when changing the provider endpoint")
        provider_id = existing["provider_id"] if existing else uid()
        values = data.model_dump(exclude={"api_key"})
        values.update({
            "provider_id": provider_id, "base_url": address, "updated_at": now(), "health": "untested",
            "last_error": "", "failure_count": 0, "cooldown_until": now(),
        })
        if data.api_key:
            values["encrypted_api_key"] = cipher(self.settings).encrypt(data.api_key.encode()).decode()
        await self.db.api_providers.update_one(
            {"provider_id": provider_id},
            {"$set": values, "$setOnInsert": {"created_at": now()}}, upsert=True,
        )
        return view(await self.db.api_providers.find_one({"provider_id": provider_id}))

    async def model(self, provider):
        config = await self.db.model_configs.find_one({
            "provider_id": provider["provider_id"], "model_id": provider["model_id"],
        })
        if config and (not config["enabled"] or "text" not in config["capabilities"]):
            raise ProviderError("model_disabled")
        model = config or {}
        return {
            "temperature": model.get("temperature", 0.7), "max_output_tokens": model.get("max_output_tokens", 900),
            "structured": "structured" in model.get("capabilities", []),
            "timeout": model.get("timeout") or provider["timeout"],
            "retries": provider["retries"] if model.get("retries") is None else model["retries"],
        }

    async def send(self, provider, model, instruction, context):
        kind = provider["provider_type"]
        base = endpoint(kind, provider["base_url"], self.settings.provider_hosts)
        try:
            key = cipher(self.settings).decrypt(provider["encrypted_api_key"].encode()).decode()
        except InvalidToken:
            raise ProviderError("credential_unreadable") from None
        model_id = provider["model_id"]
        if kind == "compatible":
            host = urlsplit(base).hostname
            resolved = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            if not resolved or any(not ipaddress.ip_address(entry[4][0]).is_global for entry in resolved):
                raise ProviderError("provider_address_rejected")
        if kind == "gemini":
            address = f"{base}/models/{quote(model_id, safe='.-_')}:generateContent"
            headers = {"x-goog-api-key": key}
            payload = {
                "systemInstruction": {"parts": [{"text": instruction}]},
                "contents": [{"role": "user", "parts": [{"text": context}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": model["temperature"],
                                     "maxOutputTokens": model["max_output_tokens"]},
            }
        else:
            address = f"{base}/chat/completions"
            headers = {"Authorization": f"Bearer {key}"}
            payload = {
                "model": model_id, "temperature": model["temperature"], "max_completion_tokens": model["max_output_tokens"],
                "messages": [{"role": "system", "content": instruction}, {"role": "user", "content": context}],
            }
            if model["structured"]:
                payload["response_format"] = {"type": "json_object"}
        try:
            async with asyncio.timeout(model["timeout"]):
                async with self.client.stream(
                    "POST", address, headers=headers, json=payload, timeout=model["timeout"],
                ) as response:
                    status = response.status_code
                    response_headers = response.headers
                    chunks = bytearray()
                    if status == 200:
                        async for chunk in response.aiter_bytes(chunk_size=16384):
                            chunks.extend(chunk)
                            if len(chunks) > 262144:
                                raise ProviderError("invalid_response")
        except (httpx.TimeoutException, TimeoutError) as exc:
            raise ProviderError("timeout") from exc
        except httpx.TransportError as exc:
            raise ProviderError("network") from exc
        if status == 429:
            raise ProviderError("rate_limited", status, retry_delay(response_headers))
        if status in {401, 403}:
            raise ProviderError("authentication", status)
        if status >= 500 or status in {408, 409, 425}:
            raise ProviderError("upstream_unavailable", status, retry_delay(response_headers))
        if status != 200:
            raise ProviderError("invalid_request", status)
        try:
            body = json.loads(chunks)
            if kind == "gemini":
                candidate = body["candidates"][0]
                reply = "".join(part.get("text", "") for part in candidate["content"]["parts"] if not part.get("thought"))
                usage = body.get("usageMetadata", {})
                return reply, usage.get("promptTokenCount"), usage.get("candidatesTokenCount")
            reply = body["choices"][0]["message"]["content"]
            usage = body.get("usage") or {}
            return reply, usage.get("prompt_tokens"), usage.get("completion_tokens")
        except (ValueError, TypeError, IndexError, KeyError, AttributeError) as exc:
            raise ProviderError("invalid_response") from exc

    async def reserve(self, provider, model, instruction, context, conversation_id, fallback, purpose):
        since = now()
        minute = since - timedelta(seconds=60)
        day = since.replace(hour=0, minute=0, second=0, microsecond=0)
        scope = f"{provider['provider_type']}:{provider['quota_group'].casefold()}"
        input_bound = len((instruction + context).encode()) + 128
        output_bound = model["max_output_tokens"]
        estimate = self.cost(provider, input_bound, output_bound)
        limits = [provider]
        candidates = await self.db.api_providers.find({
            "provider_type": provider["provider_type"], "enabled": True,
        }).to_list()
        limits += [other for other in candidates if other["quota_group"].casefold() == provider["quota_group"].casefold()]
        if self.inflight[scope] >= min(item["max_concurrency"] for item in limits):
            raise ProviderError("concurrency_limit")
        if purpose != "test" and await self.db.api_usage.find_one(
            {"quota_scope": scope, "quota_retry_until": {"$gt": since}}, {"_id": 1},
        ):
            raise ProviderError("shared_quota_cooldown")
        totals = await self.db.api_usage.aggregate([
            {"$match": {"quota_scope": scope, "timestamp": {"$gte": min(day, minute)}}},
            {"$group": {
                "_id": None,
                "rpm": {"$sum": {"$cond": [{"$gte": ["$timestamp", minute]}, 1, 0]}},
                "tpm": {"$sum": {"$cond": [{"$gte": ["$timestamp", minute]}, "$quota_tokens", 0]}},
                "rpd": {"$sum": {"$cond": [{"$gte": ["$timestamp", day]}, 1, 0]}},
                "cost": {"$sum": {"$cond": [{"$gte": ["$timestamp", day]}, "$estimated_cost", 0]}},
            }},
        ])
        used = await anext(totals, None) or {"rpm": 0, "tpm": 0, "rpd": 0, "cost": 0.0}
        if any(
            threshold and used[field] + required > threshold
            for item in limits
            for field, threshold, required in (
                ("rpm", item["rpm_limit"], 1), ("tpm", item["tpm_limit"], input_bound + output_bound),
                ("rpd", item["rpd_limit"], 1), ("cost", item["daily_budget"], estimate),
            )
        ):
            raise ProviderError("configured_quota")
        attempt = uid()
        await self.db.api_usage.insert_one({
            "attempt_id": attempt, "provider_id": provider["provider_id"], "model_id": provider["model_id"],
            "conversation_id": conversation_id, "quota_scope": scope, "purpose": purpose, "timestamp": since,
            "request_count": 1, "input_tokens": 0, "output_tokens": 0, "quota_tokens": input_bound + output_bound,
            "estimated_cost": estimate, "fallback_events": int(fallback), "rate_limit_events": 0,
            "status": "pending", "error": "",
        })
        self.inflight[scope] += 1
        return attempt, scope

    @staticmethod
    def cost(provider, input_tokens, output_tokens):
        return (input_tokens * provider["price_input_per_million"]
                + output_tokens * provider["price_output_per_million"]) / 1_000_000

    async def attempt(self, provider, model, instruction, context, response_type,
                      conversation_id, fallback, purpose):
        async with self.lock:
            attempt, scope = await self.reserve(provider, model, instruction, context, conversation_id, fallback, purpose)
        filter_by = {"attempt_id": attempt}
        try:
            reply, incoming, outgoing = await self.send(provider, model, instruction, context)
            tokens = {"input_tokens": incoming or 0, "output_tokens": outgoing or 0}
            updates = {"status": "ok", **tokens}
            if isinstance(incoming, int) and isinstance(outgoing, int) and min(incoming, outgoing) >= 0:
                updates.update(quota_tokens=incoming + outgoing, estimated_cost=self.cost(provider, incoming, outgoing))
            await self.db.api_usage.update_one(filter_by, {"$set": updates})
            if response_type:
                try:
                    raw = reply.strip()
                    if raw.startswith("```") and raw.endswith("```"):
                        raw = raw.split("\n", 1)[-1][:-3].strip()
                    reply = response_type.model_validate(json.loads(raw))
                except (ValueError, TypeError, AttributeError, ValidationError) as exc:
                    raise ProviderError("invalid_response") from exc
            await self.db.api_providers.update_one(
                {"provider_id": provider["provider_id"]},
                {"$set": {"health": "healthy", "failure_count": 0, "last_error": "", "cooldown_until": now()}},
            )
            return Result(reply, provider["provider_id"], provider["model_id"], tokens)
        except (ProviderError, OSError) as error:
            error = error if isinstance(error, ProviderError) else ProviderError("network")
            delay = max(30, min(86400, error.retry_after)) if error.category == "rate_limited" else 0
            updates = {"status": "failed", "error": error.category, "http_status": error.status,
                       "rate_limit_events": int(error.category == "rate_limited")}
            if delay:
                updates["quota_retry_until"] = now() + timedelta(seconds=delay)
            await self.db.api_usage.update_one(filter_by, {"$set": updates})
            current = await self.db.api_providers.find_one_and_update(
                {"provider_id": provider["provider_id"]},
                {"$inc": {"failure_count": 1}, "$set": {"health": "degraded", "last_error": error.category}},
                return_document=True,
            )
            if error.category in {"authentication", "invalid_request", "credential_unreadable"}:
                delay = 300
            elif current and current["failure_count"] >= 3:
                delay = max(delay, min(300, 15 * 2 ** min(5, current["failure_count"] - 3)))
            if delay:
                await self.db.api_providers.update_one(
                    {"provider_id": provider["provider_id"]},
                    {"$max": {"cooldown_until": now() + timedelta(seconds=delay)}, "$set": {"health": "cooldown"}},
                )
            await event(self.db, "PROVIDER_ERROR", data={"provider_id": provider["provider_id"], "status": error.status},
                        error=error.category)
            raise error from None
        finally:
            async with self.lock:
                self.inflight[scope] -= 1

    async def test(self, provider):
        model = await self.model(provider)
        return await self.attempt(
            provider, model, "Return a short acknowledgement.", "Connection test.", None, None, False, "test",
        )

    async def generate(self, instruction, context, response_type, conversation_id, preferred=None, purpose="chat"):
        providers = await self.db.api_providers.find({"enabled": True}).sort(
            [("priority", 1), ("provider_id", 1)],
        ).limit(24).to_list()
        providers.sort(key=lambda item: item["provider_id"] != preferred)
        error = ProviderError("no_available_provider")
        skipped = False
        attempts = 0
        try:
            async with asyncio.timeout(55):
                for provider in providers:
                    if provider["cooldown_until"] > now():
                        skipped = True
                        continue
                    try:
                        model = await self.model(provider)
                    except ProviderError as exc:
                        error, skipped = exc, True
                        continue
                    for retry in range(model["retries"] + 1):
                        attempts += 1
                        try:
                            result = await self.attempt(
                                provider, model, instruction, context, response_type, conversation_id, skipped, purpose,
                            )
                            if skipped:
                                await event(self.db, "PROVIDER_FALLBACK", data={
                                    "conversation_id": conversation_id, "provider_id": provider["provider_id"],
                                })
                            return result
                        except ProviderError as exc:
                            error = exc
                            if attempts >= 6:
                                raise error
                            if exc.category not in {"network", "timeout", "upstream_unavailable"} or retry >= model["retries"]:
                                break
                            if exc.retry_after > 3:
                                break
                            await asyncio.sleep(max(exc.retry_after, (0.35 * 2**retry) + random.random() * 0.2))
                    skipped = True
        except TimeoutError:
            raise ProviderError("routing_deadline") from None
        raise error
