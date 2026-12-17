import assert from "node:assert/strict";
import test from "node:test";
import {canCommit, permissionPattern, sameIdentity, serviceOrigin, socketURL} from "../src/protocol.js";

const identity = {tab_id: 1, window_id: 2, document_id: "current-document", chat_id: "qa",
  origin: "https://support.example.com", adapter: "first-party-v1"};
const packet = {identity, session_id: "session", conversation_id: "conversation", revision: 4,
  deadline: "2026-12-17T10:00:02Z"};
const state = {...packet, active: true};
const clock = Date.parse("2026-12-17T10:00:01Z");

test("targets an exact tab, window, document, chat, origin, and adapter", () => {
  assert(sameIdentity(identity, {...identity}));
  for (const key of Object.keys(identity)) assert(!sameIdentity(identity, {...identity, [key]: "different"}));
});
test("send requires a fresh authorization and matching execution state", () => {
  assert(canCommit(packet, state, true, false, clock));
  assert(!canCommit(packet, state, false, false, clock));
  assert(!canCommit(packet, state, true, true, clock));
  assert(!canCommit(packet, state, true, false, clock + 1000));
  assert(!canCommit(packet, {...state, revision: 3}, true, false, clock));
  assert(!canCommit(packet, {...state, conversation_id: "other"}, true, false, clock));
  assert(!canCommit(packet, {...state, active: false}, true, false, clock));
});
test("only secure origins and explicit loopback development addresses are accepted", () => {
  assert.equal(serviceOrigin("https://support.example.com"), identity.origin);
  assert.equal(permissionPattern("http://localhost:3000"), "http://localhost/*");
  assert.equal(socketURL(serviceOrigin("https://api.example.com")), "wss://api.example.com/v1/device/ws");
  for (const value of ["http://example.com", "file:///x", "https://u:p@example.com", "https://example.com/?secret=x"]) {
    assert.throws(() => serviceOrigin(value));
  }
});
