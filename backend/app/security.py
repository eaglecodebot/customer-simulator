from datetime import timedelta
from hashlib import sha256
from secrets import token_urlsafe

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from cryptography.fernet import Fernet
from fastapi import HTTPException, Request
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from .database import event, increment_window, now, uid

PASSWORDS = PasswordHasher()
COOKIE = "simulator_admin"


def digest(value):
    return sha256(value.encode()).hexdigest()


def cipher(settings):
    return Fernet(settings.encryption_key.get_secret_value().encode())


async def bootstrap(db, settings):
    email = settings.admin_email.strip().casefold()
    if not await db.users.find_one({"email": email}):
        password_hash = await run_in_threadpool(PASSWORDS.hash, settings.admin_password.get_secret_value())
        await db.users.update_one(
            {"email": email},
            {"$setOnInsert": {"email": email, "password_hash": password_hash, "role": "admin",
                              "account_status": "active", "created_at": now(), "updated_at": now()}},
            upsert=True,
        )


def verify(password_hash, password):
    try:
        return PASSWORDS.verify(password_hash, password)
    except VerificationError:
        return False


async def login(request, credentials):
    db = request.app.state.db
    email = credentials.email.strip().casefold()
    if await increment_window(db, f"email:{digest(email)}", 60) > 8 or await increment_window(db, "all-login", 60) > 40:
        raise HTTPException(429, "Too many login attempts")
    user = await db.users.find_one({"email": email, "account_status": "active", "role": "admin"})
    reference = user or await db.users.find_one({"role": "admin"})
    valid = reference and await run_in_threadpool(verify, reference["password_hash"], credentials.password)
    if not user or not valid:
        raise HTTPException(401, "Invalid email or password")
    if PASSWORDS.check_needs_rehash(user["password_hash"]):
        replacement = await run_in_threadpool(PASSWORDS.hash, credentials.password)
        await db.users.update_one({"_id": user["_id"], "password_hash": user["password_hash"]},
                                  {"$set": {"password_hash": replacement, "updated_at": now()}})
    previous = request.cookies.get(COOKIE)
    if previous:
        await db.credentials.delete_one({"digest": digest(previous), "kind": "admin"})
    token = token_urlsafe(32)
    await db.credentials.insert_one({
        "digest": digest(token), "kind": "admin", "email": email, "expires_at": now() + timedelta(hours=8),
    })
    await event(db, "ADMIN_LOGIN", data={"email": email})
    return token


async def admin(request: Request):
    token = request.cookies.get(COOKIE, "")
    db = request.app.state.db
    credential = await db.credentials.find_one({
        "digest": digest(token), "kind": "admin", "expires_at": {"$gt": now()},
    }) if token else None
    user = await db.users.find_one({
        "email": credential["email"], "account_status": "active", "role": "admin",
    }, {"_id": 0, "email": 1, "role": 1}) if credential else None
    if not user:
        raise HTTPException(401, "Sign in required")
    return user


def trusted_dashboard(request: Request):
    if request.headers.get("origin") != request.app.state.settings.dashboard_origin:
        raise HTTPException(403, "Dashboard origin required")


def valid_extension(origin, settings):
    if settings.extension_id:
        return origin == f"chrome-extension://{settings.extension_id}"
    suffix = origin.removeprefix("chrome-extension://")
    return settings.local_dev and origin.startswith("chrome-extension://") and len(suffix) == 32 and not (
        set(suffix) - set("abcdefghijklmnop")
    )


async def make_pair_code(db):
    code = token_urlsafe(27)
    expires = now() + timedelta(minutes=5)
    await db.credentials.insert_one({"digest": digest(code), "kind": "pair", "expires_at": expires})
    return {"code": code, "expires_at": expires}


async def pair_device(db, data):
    if await increment_window(db, "device-pair", 60) > 20:
        raise HTTPException(429, "Too many pairing requests")
    credential = await db.credentials.find_one_and_delete({
        "digest": digest(data.code), "kind": "pair", "expires_at": {"$gt": now()},
    })
    if not credential:
        raise HTTPException(401, "Pairing code is invalid or expired")
    token = token_urlsafe(40)
    try:
        record = await db.browser_devices.find_one_and_update(
            {"extension_installation_id": data.installation_id},
            {"$set": {"credential_digest": digest(token), "label": data.label, "authentication_status": "paired",
                      "connection_status": "offline", "last_heartbeat": now()},
             "$setOnInsert": {"device_id": uid(), "created_at": now()}},
            upsert=True, return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError as exc:
        raise HTTPException(409, "Generate a new pairing code") from exc
    await event(db, "DEVICE_PAIRED", data={"device_id": record["device_id"]})
    return {"device_id": record["device_id"], "token": token}
