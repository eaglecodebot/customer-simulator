import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {JSDOM} from "jsdom";

const adapter = readFileSync(new URL("../src/adapter.js", import.meta.url), "utf8");
const content = readFileSync(new URL("../src/content.js", import.meta.url), "utf8");
const hold = (milliseconds = 85) => new Promise(resolve => setTimeout(resolve, milliseconds));
const markup = `<section data-qa-chat data-qa-authorized="true" data-qa-conversation-id="one">
  <div data-qa-messages><div data-qa-message-id="support-1" data-qa-sender="support">
    <strong>Support label</strong><span data-qa-text>Hello, how can I help?</span>
  </div></div>
  <textarea data-qa-input></textarea><button data-qa-send>Send</button>
</section><div id="unrelated">Unrelated private page data.</div>`;

function fixture(t, onlyAdapter = false) {
  const dom = new JSDOM(markup, {url: "https://qa.example.test", runScripts: "outside-only"});
  t.after(() => dom.window.close());
  const {window} = dom;
  const reports = [];
  let listener;
  window.chrome = {runtime: {
    id: "fixture-extension",
    onMessage: {addListener(callback) {listener = callback;}},
    sendMessage(packet) {reports.push(packet); return Promise.resolve({ok: true});},
  }};
  window.eval(adapter);
  if (!onlyAdapter) window.eval(content);
  const {document} = window;
  const root = document.querySelector("[data-qa-chat]");
  const composer = root.querySelector("[data-qa-input]");
  const button = root.querySelector("[data-qa-send]");
  const messages = root.querySelector("[data-qa-messages]");
  function request(packet) {
    return new Promise(resolve => listener(packet, {id: "fixture-extension"}, resolve));
  }
  function append(id, sender, value) {
    const row = document.createElement("article");
    row.dataset.qaMessageId = id;
    row.dataset.qaSender = sender;
    const body = document.createElement("p");
    body.dataset.qaText = "true";
    body.textContent = value;
    row.append(body);
    messages.append(row);
  }
  function authorizeSend(prepare, text, chatId = "one") {
    return request({op: "send", chatId, prepare, text, deadline: new Date(Date.now() + 1500).toISOString()});
  }
  return {document, reports, root, button, composer, messages, request, append, authorizeSend,
    detect: window.simulatorChatAdapter};
}

test("extracts marked QA messages from the DOM and ignores unrelated text", t => {
  const chat = fixture(t);
  assert.equal(chat.reports[0].op, "found");
  assert.equal(chat.reports[0].chatId, "one");
  assert.equal(chat.reports[0].lines.length, 1);
  assert.equal(chat.reports[0].lines[0].text, "Hello, how can I help?");
  assert(!JSON.stringify(chat.reports).includes("private"));
  chat.root.removeAttribute("data-qa-authorized");
  assert.equal(chat.detect.getSessionIdentity(), null);
});

test("observes appended messages and refuses reused stable IDs", async t => {
  const chat = fixture(t);
  chat.append("support-2", "support", "Try the export menu.");
  await hold();
  assert.equal(chat.reports.at(-1).op, "new");
  assert.equal(chat.reports.at(-1).added[0].dom_id, "support-2");
  chat.append("support-2", "support", "Conflicting row.");
  await hold();
  assert.equal(chat.reports.at(-1).op, "lost");
  assert.match(chat.reports.at(-1).reason, /reused/);
});

test("fills the tested composer, confirms a new outgoing row and refuses replay", async t => {
  const chat = fixture(t);
  let clicks = 0;
  chat.button.addEventListener("click", () => {
    clicks++;
    chat.append("customer-1", "customer", chat.composer.value);
    chat.composer.value = "";
  });
  const grant = await chat.request({op: "prepare", chatId: "one"});
  assert(grant.ok);
  const delivery = await chat.authorizeSend(grant.prepare, "Please show me how to export.");
  assert.equal(delivery.line.dom_id, "customer-1");
  assert.equal(delivery.line.sender, "customer");
  assert.equal(clicks, 1);
  const replay = await chat.authorizeSend(grant.prepare, "Please show me how to export.");
  assert(!replay.ok);
  assert.equal(clicks, 1);
});

test("stale grants fail when the transcript, composer or chat identity changes", async t => {
  const chat = fixture(t);
  let clicks = 0;
  chat.button.onclick = () => clicks++;
  const first = await chat.request({op: "prepare", chatId: "one"});
  chat.append("support-2", "support", "New information.");
  assert(!(await chat.authorizeSend(first.prepare, "Old answer.")).ok);
  const second = await chat.request({op: "prepare", chatId: "one"});
  chat.composer.value = "Manual draft";
  assert(!(await chat.authorizeSend(second.prepare, "Would overwrite manual input.")).ok);
  assert.equal(chat.composer.value, "Manual draft");
  chat.composer.value = "";
  const third = await chat.request({op: "prepare", chatId: "one"});
  chat.root.dataset.qaConversationId = "new-chat";
  assert(!(await chat.authorizeSend(third.prepare, "Wrong recipient.")).ok);
  assert.equal(clicks, 0);
});

test("cancellation before the button click clears the automated draft", async t => {
  const chat = fixture(t);
  let clicks = 0;
  chat.button.disabled = true;
  chat.composer.addEventListener("input", () => {
    if (chat.composer.value) queueMicrotask(() => {chat.button.disabled = false;});
  });
  chat.button.addEventListener("click", () => clicks++);
  const prepared = await chat.request({op: "prepare", chatId: "one"});
  const pending = chat.authorizeSend(prepared.prepare, "Pending reply.");
  await chat.request({op: "cancel"});
  assert(!(await pending).ok);
  assert.equal(chat.composer.value, "");
  assert.equal(clicks, 0);
});

test("keeps scrolling untouched and rejects ambiguous composers", t => {
  const chat = fixture(t, true);
  chat.messages.scrollTop = 22;
  assert(chat.detect.getSessionIdentity());
  assert.equal(chat.detect.readMessages(chat.messages).length, 1);
  assert.equal(chat.messages.scrollTop, 22);
  const ambiguous = chat.composer.cloneNode();
  chat.root.append(ambiguous);
  assert.equal(chat.detect.getSessionIdentity(), null);
});

test("older virtualized rows never trigger a new support turn", async t => {
  const chat = fixture(t);
  chat.append("older", "support", "Historical advice.");
  chat.messages.prepend(chat.messages.lastChild);
  await hold();
  assert.equal(chat.reports.length, 1);
  const prepared = await chat.request({op: "prepare", chatId: "one"});
  assert.equal(JSON.stringify(prepared.observed), '["support-1"]');
  chat.append("live-2", "support", "Fresh information.");
  await hold();
  assert.equal(chat.reports.at(-1).added[0].dom_id, "live-2");
  chat.messages.replaceChildren();
  chat.append("no-anchor", "support", "Unanchored information.");
  await hold();
  assert.equal(chat.reports.at(-1).op, "lost");
});
