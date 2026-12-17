from datetime import UTC, datetime, timedelta
from uuid import uuid4

from pymongo import ASCENDING as ASC, DESCENDING as DESC, AsyncMongoClient
from pymongo.errors import CollectionInvalid


def now():
    return datetime.now(UTC)


def uid():
    return uuid4().hex


def public(record, *private):
    if record is None:
        return None
    return {key: value for key, value in record.items() if key not in {"_id", *private}}


IDENTIFIERS = {
    "users": ("email", "password_hash", "role", "account_status"),
    "api_providers": ("provider_id", "provider_type", "encrypted_api_key"),
    "api_usage": ("attempt_id", "provider_id", "timestamp"),
    "model_configs": ("config_id", "provider_id", "model_id"),
    "browser_devices": ("device_id", "extension_installation_id", "authentication_status"),
    "browser_sessions": ("session_id", "device_id", "conversation_id", "status"),
    "customer_scenarios": ("scenario_id", "natural_language_instruction", "created_at"),
    "conversations": ("conversation_id", "session_id", "start_time"),
    "conversation_messages": ("message_id", "conversation_id", "session_id", "sender", "delivery_status", "sequence_number"),
    "conversation_evaluations": ("conversation_id", "created_at"),
    "session_events": ("event_id", "event_type", "timestamp"),
    "system_settings": ("setting_name",),
    "credentials": ("digest", "kind", "expires_at"),
    "request_limits": ("expires_at",),
}

INDEXES = {
    "users": [("email", True)],
    "api_providers": [("provider_id", True), ([("enabled", ASC), ("priority", ASC)], False)],
    "api_usage": [
        ("attempt_id", True),
        ([("provider_id", ASC), ("timestamp", DESC)], False),
        ([("quota_scope", ASC), ("timestamp", DESC)], False),
        ([("conversation_id", ASC), ("timestamp", DESC)], False),
        ("timestamp", False),
    ],
    "model_configs": [("config_id", True), ([("provider_id", ASC), ("model_id", ASC)], True)],
    "browser_devices": [("device_id", True), ("extension_installation_id", True), ("last_heartbeat", False)],
    "browser_sessions": [
        ("session_id", True), ([("device_id", ASC), ("browser_tab_id", ASC), ("browser_window_id", ASC), ("document_id", ASC), ("chat_id", ASC)], True),
        ([("device_id", ASC), ("status", ASC)], False), ([("status", ASC), ("updated_at", DESC)], False),
        ("updated_at", False),
    ],
    "customer_scenarios": [("scenario_id", True), ("created_at", False)],
    "conversations": [
        ("conversation_id", True), ("start_time", False), ("end_time", False),
        ([("session_id", ASC), ("start_time", DESC)], False),
        ([("scenario_id", ASC), ("start_time", DESC)], False),
        ([("resolution_status", ASC), ("start_time", DESC)], False),
    ],
    "conversation_messages": [
        ("message_id", True),
        ([("conversation_id", ASC), ("sequence_number", ASC)], True),
        ([("conversation_id", ASC), ("idempotency_key", ASC)], True),
        ([("conversation_id", ASC), ("dom_id", ASC)], False),
        ([("conversation_id", ASC), ("delivery_status", ASC), ("sequence_number", ASC)], False),
    ],
    "conversation_evaluations": [("conversation_id", True), ("created_at", False)],
    "session_events": [
        ("event_id", True), ([("session_id", ASC), ("timestamp", DESC)], False),
        ([("event_type", ASC), ("timestamp", DESC)], False),
    ],
    "system_settings": [("setting_name", True)],
    "credentials": [("digest", True)],
}


async def connect(settings):
    client = AsyncMongoClient(
        settings.mongodb_uri.get_secret_value(), tz_aware=True,
        maxPoolSize=settings.mongodb_max_pool_size, minPoolSize=settings.mongodb_min_pool_size,
        serverSelectionTimeoutMS=5000, connectTimeoutMS=5000, retryWrites=True,
    )
    try:
        hello = await client.admin.command("hello")
        if not hello.get("setName") and hello.get("msg") != "isdbgrid":
            raise RuntimeError("MongoDB must run as a replica set or sharded cluster")
        database = client[settings.mongodb_database]
        await initialize(database)
    except BaseException:
        await client.close()
        raise
    return client, database


async def initialize(db):
    existing = set(await db.list_collection_names())
    for name, fields in IDENTIFIERS.items():
        properties = {key: {"bsonType": "string"} for key in fields}
        for key in {"created_at", "start_time", "timestamp", "expires_at"} & properties.keys():
            properties[key] = {"bsonType": "date"}
        if "sequence_number" in properties:
            properties["sequence_number"] = {"bsonType": ["int", "long"]}
        validator = {"$jsonSchema": {"bsonType": "object", "required": list(fields), "properties": properties}}
        if name not in existing:
            try:
                await db.create_collection(name, validator=validator)
            except CollectionInvalid:
                pass
        for keys, unique in INDEXES.get(name, []):
            await db[name].create_index(keys, unique=unique)
    for name in ("credentials", "request_limits"):
        await db[name].create_index("expires_at", expireAfterSeconds=0)
    await db.system_settings.update_one(
        {"setting_name": "controls"},
        {"$setOnInsert": {"setting_value": {"emergency": False, "max_active_sessions": None},
                          "revision": 0, "updated_at": now()}},
        upsert=True,
    )
    await db.system_settings.update_one(
        {"setting_name": "schema"}, {"$setOnInsert": {"setting_value": 1, "updated_at": now()}}, upsert=True,
    )


async def event(db, event_type, session_id="", data=None, error="", event_id=None, txn=None):
    await db.session_events.insert_one({
        "event_id": event_id or uid(), "session_id": session_id, "event_type": event_type,
        "event_data": data or {}, "error_details": error, "timestamp": now(),
    }, session=txn)


async def increment_window(db, bucket, seconds):
    from pymongo import ReturnDocument

    current = now()
    window = int(current.timestamp()) // seconds
    result = await db.request_limits.find_one_and_update(
        {"_id": f"{bucket}:{window}"},
        {"$inc": {"count": 1}, "$setOnInsert": {"expires_at": current + timedelta(seconds=seconds * 2)}},
        upsert=True, return_document=ReturnDocument.AFTER,
    )
    return result["count"]
