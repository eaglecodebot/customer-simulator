import {canCommit, id, permissionPattern, sameIdentity, serviceOrigin, socketURL} from "./protocol.js";

const bindings = new Map();
const claims = new Map();
const journal = new Set();
const journalWriting = new Set();
const outstanding = new Map();
const contentPackets = new Map();
let config = {};
let ws;
let authenticated = false;
let lastHeartbeat = 0;
let remoteEmergency = true;
let localEmergency = false;
let retry = 750;
let timer;
let heartbeat;
let registering;
let storageWrite = Promise.resolve();

const canSend = () => connected() && !remoteEmergency && !localEmergency && Date.now() - lastHeartbeat < 25000;
const connected = () => authenticated && ws?.readyState === WebSocket.OPEN;

const ready = (async () => {
  await chrome.storage.local.setAccessLevel({accessLevel: "TRUSTED_CONTEXTS"});
  const stored = await chrome.storage.local.get(["settings", "installation", "stop", "attempted"]);
  config = stored.settings || {};
  localEmergency = Boolean(stored.stop);
  for (const key of stored.attempted || []) journal.add(key);
  if (!stored.installation) await chrome.storage.local.set({installation: id()});
  const session = await chrome.storage.session.get(["outbox"]);
  for (const saved of session.outbox || []) outstanding.set(saved.packet.event_id, saved);
  await chrome.alarms.create("maintain", {periodInMinutes: 1});
  await setupScripts();
})();

ready.then(connect).catch(error => console.warn("Simulator initialization:", error.message));

function persistOutbox() {
  storageWrite = storageWrite.catch(() => {}).then(() =>
    chrome.storage.session.set({outbox: [...outstanding.values()]}));
  return storageWrite;
}

function post(frame) {
  if (connected()) ws.send(JSON.stringify(frame));
}

function enqueue(packet, tabId = null) {
  if (outstanding.size >= 350) {
    localEmergency = true;
    remoteEmergency = true;
    void chrome.storage.local.set({stop: true});
    void cancelAll();
    ws?.close();
    throw new Error("Message queue limit reached. Automation paused.");
  }
  const complete = {...packet, event_id: id()};
  outstanding.set(complete.event_id, {packet: complete, tabId});
  return persistOutbox().then(() => post(complete));
}

async function setupScripts() {
  if (registering) return registering;
  registering = (async () => {
    const current = await chrome.scripting.getRegisteredContentScripts({ids: ["qa-chat"]});
    if (current.length) await chrome.scripting.unregisterContentScripts({ids: ["qa-chat"]});
    if (!config.chatOrigin) return;
    const pattern = permissionPattern(config.chatOrigin);
    if (!await chrome.permissions.contains({origins: [pattern]})) return;
    await chrome.scripting.registerContentScripts([{
      id: "qa-chat", matches: [pattern], js: ["src/adapter.js", "src/content.js"],
      runAt: "document_idle", allFrames: false, persistAcrossSessions: true,
    }]);
    const tabs = await chrome.tabs.query({url: pattern});
    await Promise.allSettled(tabs.filter(tab => tab.id && tab.url && new URL(tab.url).origin === config.chatOrigin)
      .map(tab => chrome.scripting.executeScript({
        target: {tabId: tab.id}, files: ["src/adapter.js", "src/content.js"],
      })));
  })().finally(() => { registering = null; });
  return registering;
}

function connect() {
  if (!config.token || !config.backend || (ws && ws.readyState <= WebSocket.OPEN)) return;
  clearTimeout(timer);
  const socket = new WebSocket(socketURL(config.backend));
  ws = socket;
  socket.onopen = () => socket.send(JSON.stringify({type: "AUTH", token: config.token, device_id: config.deviceID}));
  socket.onmessage = event => {
    if (socket !== ws) return;
    let packet;
    try { packet = JSON.parse(event.data); } catch { return; }
    void handle(packet).catch(error => console.warn("Simulator packet:", error.message));
  };
  socket.onclose = event => {
    if (socket !== ws) return;
    authenticated = false;
    remoteEmergency = true;
    clearInterval(heartbeat);
    void cancelAll();
    if (event.code === 4401 || event.code === 4403) {
      config = {...config, token: ""};
      outstanding.clear();
      void persistOutbox();
      void chrome.storage.local.set({settings: config});
      return;
    }
    timer = setTimeout(connect, retry + Math.random() * 250);
    retry = Math.min(retry * 2, 15000);
  };
}

async function syncTabs() {
  if (!config.chatOrigin) return;
  const tabs = await chrome.tabs.query({url: permissionPattern(config.chatOrigin)});
  await Promise.allSettled(tabs.filter(tab => tab.id && tab.url && new URL(tab.url).origin === config.chatOrigin)
    .map(tab => chrome.tabs.sendMessage(tab.id, {op: "scan"}, {frameId: 0})));
}

function tabRequest(binding, payload) {
  return chrome.tabs.sendMessage(binding.identity.tab_id, payload, {documentId: binding.identity.document_id});
}

async function cancelAll() {
  claims.clear();
  await Promise.allSettled([...bindings.values()].map(binding => {
    binding.active = false;
    return tabRequest(binding, {op: "cancel"});
  }));
}

async function invalidate(binding, reason) {
  const tabId = binding.identity.tab_id;
  binding.active = false;
  claims.delete(tabId);
  if (bindings.get(tabId) === binding) bindings.delete(tabId);
  await Promise.allSettled([
    tabRequest(binding, {op: "cancel"}),
    binding.session_id ? enqueue({type: "CHAT_IDENTITY_CHANGED", identity: binding.identity, session_id: binding.session_id,
      conversation_id: binding.conversation_id, reason}) : Promise.resolve(),
  ]);
}

async function activeTab(binding) {
  try {
    const tab = await chrome.tabs.get(binding.identity.tab_id);
    return tab.active && tab.windowId === binding.identity.window_id && !tab.discarded &&
      tab.url && new URL(tab.url).origin === binding.identity.origin;
  } catch {
    return false;
  }
}

async function handle(packet) {
  if (packet.type === "DEVICE_CONNECTED") {
    authenticated = true;
    lastHeartbeat = Date.now();
    remoteEmergency = packet.emergency;
    retry = 750;
    clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (Date.now() - lastHeartbeat > 25500) {
        ws?.close();
        return;
      }
      post({type: "HEARTBEAT"});
    }, 15000);
    for (const item of outstanding.values()) post(item.packet);
    await syncTabs();
    return;
  }
  if (["HEARTBEAT_ACK", "EMERGENCY_STOP", "SYNC_CONTROL"].includes(packet.type)) {
    lastHeartbeat = Date.now();
    remoteEmergency = packet.emergency;
    if (remoteEmergency) await cancelAll();
    return;
  }
  if (packet.type === "ACK" || packet.type === "NACK") {
    const item = outstanding.get(packet.event_id);
    if (!item) return;
    outstanding.delete(packet.event_id);
    await persistOutbox();
    if (item.packet.type === "SESSION_DISCOVERED" && packet.type === "ACK" && packet.result?.session_id) {
      const binding = bindings.get(item.tabId);
      if (binding && sameIdentity(binding.identity, item.packet.identity) && packet.result.revision >= binding.revision) {
        Object.assign(binding, packet.result, {active: ["active", "approval"].includes(packet.result.status)});
        await flushContent(binding);
      }
    } else if (packet.type === "NACK" && item.packet.type === "MESSAGE_SENT") {
      await enqueue({...item.packet, type: "MESSAGE_SEND_FAILED", line: undefined, reason: "Server rejected delivery proof"});
    }
    return;
  }
  const binding = bindings.get(packet.identity?.tab_id);
  if (!binding || !sameIdentity(binding.identity, packet.identity) || packet.revision < binding.revision) return;
  if (packet.type === "REQUEST_TRANSCRIPT") {
    await tabRequest(binding, {op: "scan"}).catch(() => null);
    return;
  }
  if (packet.type === "OFFER_SEND") {
    if (!canSend() || !binding.active || packet.revision !== binding.revision ||
        packet.conversation_id !== binding.conversation_id || packet.session_id !== binding.session_id ||
        journal.has(packet.message_id) || claims.has(binding.identity.tab_id)) return;
    if (!await activeTab(binding)) {
      await invalidate(binding, "The selected tab changed in this window");
      return;
    }
    const response = await tabRequest(binding, {op: "prepare", chatId: binding.identity.chat_id}).catch(() => null);
    if (!response?.ok) {
      await invalidate(binding, response?.reason || "Chat composer is unavailable");
      return;
    }
    if (!canSend() || !binding.active || claims.has(binding.identity.tab_id)) return;
    const tabId = binding.identity.tab_id;
    claims.set(tabId, {packet, prepare: response.prepare, expires: Date.now() + 3500});
    setTimeout(() => {
      if (claims.get(tabId)?.packet === packet) claims.delete(tabId);
    }, 3550);
    post({type: "CLAIM_SEND", event_id: id(), identity: binding.identity, session_id: binding.session_id,
      conversation_id: binding.conversation_id, revision: binding.revision, message_id: packet.message_id,
      observed: response.observed});
    return;
  }
  if (packet.type === "COMMIT_SEND") {
    await commit(packet, binding);
    return;
  }
  if (!["START_SESSION", "RESUME_SESSION", "PAUSE_SESSION", "STOP_SESSION", "UPDATE_SCENARIO",
        "UPDATE_INSTRUCTIONS", "CHANGE_PERSONALITY", "UPDATE_RESPONSE_DELAY"].includes(packet.type)) return;
  Object.assign(binding, {session_id: packet.session_id, conversation_id: packet.conversation_id, revision: packet.revision});
  if (["START_SESSION", "RESUME_SESSION"].includes(packet.type)) binding.active = !localEmergency && !remoteEmergency;
  if (["PAUSE_SESSION", "STOP_SESSION"].includes(packet.type)) binding.active = false;
  if (!binding.active) {
    claims.delete(binding.identity.tab_id);
    await tabRequest(binding, {op: "cancel"}).catch(() => null);
  }
  if (packet.type === "STOP_SESSION") await tabRequest(binding, {op: "scan"}).catch(() => null);
  await flushContent(binding);
}

async function commit(packet, binding) {
  const key = packet.message_id;
  const tabId = binding.identity.tab_id;
  const claim = claims.get(tabId);
  if (!claim || claim.packet.message_id !== key || claim.expires < Date.now() ||
      !canCommit(packet, binding, canSend(), journal.has(key) || journalWriting.has(key))) return;
  journalWriting.add(key);
  let delivered;
  try {
    if (!await activeTab(binding)) throw new Error("Window or tab changed before send");
    journal.add(key);
    while (journal.size > 600) journal.delete(journal.values().next().value);
    await chrome.storage.local.set({attempted: [...journal]});
    if (!canCommit(packet, binding, canSend(), false) || claims.get(tabId) !== claim) {
      throw new Error("Send authorization expired or stopped");
    }
    delivered = await tabRequest(binding, {
      op: "send", chatId: binding.identity.chat_id, prepare: claim.prepare,
      deadline: packet.deadline, text: packet.text,
    });
  } catch (error) {
    delivered = {ok: false, reason: error.message};
  } finally {
    journalWriting.delete(key);
    if (claims.get(tabId) === claim) claims.delete(tabId);
  }
  await enqueue({type: delivered?.ok ? "MESSAGE_SENT" : "MESSAGE_SEND_FAILED", identity: packet.identity,
    session_id: packet.session_id, conversation_id: packet.conversation_id, message_id: key,
    line: delivered?.line, reason: delivered?.ok ? "" : String(delivered?.reason || "Unable to verify send").slice(0, 180)});
  if (!delivered?.ok) binding.active = false;
}

async function flushContent(binding) {
  if (!binding.session_id || !binding.conversation_id) return;
  const key = binding.identity.tab_id;
  const list = contentPackets.get(key) || [];
  contentPackets.delete(key);
  for (const line of list) {
    await enqueue({type: line.sender === "support" ? "INCOMING_MESSAGE" : "OUTGOING_MESSAGE",
      identity: binding.identity, session_id: binding.session_id, conversation_id: binding.conversation_id, line});
  }
}

async function fromContent(message, sender) {
  if (!sender.tab?.id || sender.frameId !== 0 || !sender.documentId || !sender.url ||
      !config.chatOrigin || new URL(sender.url).origin !== config.chatOrigin) return {ok: false};
  const identity = {
    tab_id: sender.tab.id, window_id: sender.tab.windowId, document_id: sender.documentId,
    origin: config.chatOrigin, adapter: "first-party-v1", chat_id: message.chatId,
  };
  const previous = bindings.get(sender.tab.id);
  if (message.op === "found") {
    if (previous && !sameIdentity(previous.identity, identity)) await invalidate(previous, "Chat or document changed");
    if (!sameIdentity(previous?.identity, identity)) {
      contentPackets.delete(sender.tab.id);
      bindings.set(sender.tab.id, {identity, revision: -1, active: false});
    }
    if (connected()) {
      await enqueue({type: "SESSION_DISCOVERED", identity, snapshot: message.lines,
        reason: ""}, sender.tab.id);
    }
    return {ok: true};
  }
  if (!previous || !sameIdentity(previous.identity, identity)) return {ok: false};
  if (message.op === "lost") {
    if (previous.session_id) await invalidate(previous, message.reason || "Chat changed");
    else bindings.delete(sender.tab.id);
  } else if (message.op === "new") {
    if (!previous.session_id || !previous.conversation_id || !connected()) {
      if (connected()) await enqueue({type: "SESSION_DISCOVERED", identity, snapshot: message.lines}, sender.tab.id);
    } else {
      const pending = contentPackets.get(sender.tab.id) || [];
      contentPackets.set(sender.tab.id, [...pending, ...message.added].slice(-60));
      await flushContent(previous);
    }
  }
  return {ok: true};
}

async function fromUI(message) {
  if (message.op === "status") {
    return {backend: config.backend || "", chatOrigin: config.chatOrigin || "", deviceID: config.deviceID || "",
      connected: connected(), localEmergency, remoteEmergency, chats: bindings.size};
  }
  if (message.op === "pair") {
    const backend = serviceOrigin(message.backend);
    const chatOrigin = serviceOrigin(message.chatOrigin);
    if (!await chrome.permissions.contains({origins: [permissionPattern(backend), permissionPattern(chatOrigin)]})) {
      throw new Error("Grant access to the backend and QA chat first.");
    }
    const {installation} = await chrome.storage.local.get("installation");
    const response = await fetch(backend + "/v1/device/pair", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({installation_id: installation, code: message.code, label: message.label || "Chrome"}),
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Pairing failed");
    const old = ws;
    ws = null;
    authenticated = false;
    remoteEmergency = true;
    clearInterval(heartbeat);
    clearTimeout(timer);
    old?.close();
    await cancelAll();
    bindings.clear();
    outstanding.clear();
    contentPackets.clear();
    await persistOutbox();
    config = {backend, chatOrigin, token: data.token, deviceID: data.device_id};
    await chrome.storage.local.set({settings: config});
    await setupScripts();
    connect();
    return {ok: true};
  }
  if (message.op === "emergency") {
    localEmergency = true;
    await chrome.storage.local.set({stop: true});
    await cancelAll();
    await Promise.allSettled([...bindings.values()].map(binding => invalidate(binding, "Local emergency stop")));
    return {ok: true};
  }
  if (message.op === "resetLocal") {
    localEmergency = false;
    await chrome.storage.local.set({stop: false});
    await syncTabs();
    return {ok: true};
  }
  return {ok: false};
}

let input = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message.op !== "string") return false;
  const base = chrome.runtime.getURL("");
  if (sender.url?.startsWith(base)) {
    ready.then(() => fromUI(message)).then(respond, error => respond({ok: false, error: error.message}));
  } else if (sender.tab) {
    input = input.catch(() => {}).then(() => ready).then(() => fromContent(message, sender));
    input.then(respond, error => respond({ok: false, error: error.message}));
  } else {
    return false;
  }
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === "maintain") void ready.then(connect); });
chrome.runtime.onStartup.addListener(() => { void ready.then(connect); });
chrome.tabs.onRemoved.addListener(tabId => {
  const binding = bindings.get(tabId);
  if (binding?.session_id) void invalidate(binding, "Chat tab closed");
  else bindings.delete(tabId);
});
chrome.tabs.onAttached.addListener(tabId => {
  const binding = bindings.get(tabId);
  if (binding?.session_id) void invalidate(binding, "Chat tab moved to another window");
  else bindings.delete(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  const binding = bindings.get(tabId);
  if (binding?.session_id && (change.status === "loading" || change.discarded)) {
    void invalidate(binding, "Chat page navigated or was unloaded");
  }
});
chrome.tabs.onActivated.addListener(({tabId, windowId}) => {
  for (const binding of bindings.values()) {
    if (binding.active && binding.identity.window_id === windowId && binding.identity.tab_id !== tabId) {
      void invalidate(binding, "The selected tab changed in this window");
    }
  }
  void chrome.tabs.sendMessage(tabId, {op: "scan"}, {frameId: 0}).catch(() => {});
});
