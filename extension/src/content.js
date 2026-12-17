(() => {
  if (globalThis.simulatorChatContent) {
    globalThis.simulatorChatContent();
    return;
  }
  const adapter = globalThis.simulatorChatAdapter;
  let current;
  let observer;
  let prepare;
  let waiting;
  let timer;
  let alive = true;
  const observed = new Map();
  const historical = new Set();

  function report(message) {
    return chrome.runtime.sendMessage(message).catch(() => null);
  }

  function matches(a, b) {
    return a && b && a.root === b.root && a.chatId === b.chatId && a.input === b.input &&
      a.send === b.send && a.messages === b.messages;
  }

  function finish(result) {
    if (!waiting) return;
    clearTimeout(waiting.timeout);
    const resultCallback = waiting.done;
    waiting = null;
    resultCallback(result);
  }

  function lost(reason) {
    if (!current) return;
    void report({op: "lost", chatId: current.chatId, reason});
    finish({ok: false, reason});
    prepare = null;
    observer?.disconnect();
    current = null;
    observed.clear();
    historical.clear();
  }

  function scan(announce = false) {
    if (!alive) return;
    const fresh = adapter.getSessionIdentity();
    if (current && !matches(current, fresh)) lost("The chat or its composer changed");
    if (!fresh) return;
    let rows;
    try {
      rows = adapter.readMessages(fresh.messages);
    } catch (error) {
      lost(error.message);
      return;
    }
    if (!current || announce) {
      current = fresh;
      observer?.disconnect();
      observer = adapter.observeNewMessages(fresh.root, schedule);
      for (const line of rows) observed.set(line.dom_id, line.text);
      void report({op: "found", chatId: fresh.chatId, lines: rows.filter(line => !historical.has(line.dom_id))});
      return;
    }
    const anchor = rows.findLastIndex(line => observed.has(line.dom_id) && !historical.has(line.dom_id));
    if (rows.length && observed.size && anchor < 0) {
      lost("The visible message history no longer overlaps the tracked conversation");
      return;
    }
    const verified = waiting && adapter.verifyMessageSent(rows, waiting.before, waiting.text);
    if (verified) {
      observed.set(verified.dom_id, verified.text);
      finish({ok: true, line: verified});
    }
    const added = [];
    for (const [index, line] of rows.entries()) {
      if (observed.has(line.dom_id)) {
        if (observed.get(line.dom_id) !== line.text) {
          lost("A chat message ID was reused or edited");
          return;
        }
      } else {
        observed.set(line.dom_id, line.text);
        if (index < anchor) historical.add(line.dom_id);
        else added.push(line);
      }
    }
    while (observed.size > 1500) {
      const oldest = observed.keys().next().value;
      historical.delete(oldest);
      observed.delete(oldest);
    }
    if (added.length) void report({op: "new", chatId: fresh.chatId, added, lines: rows.filter(line => !historical.has(line.dom_id))});
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, 40);
  }

  const structural = new MutationObserver(records => {
    if (current?.root.isConnected) return;
    if (current || records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 &&
      (node.matches?.("[data-qa-chat]") || node.querySelector?.("[data-qa-chat]"))))) schedule();
  });
  structural.observe(document.documentElement, {subtree: true, childList: true});

  globalThis.simulatorChatContent = () => scan(true);
  window.addEventListener("pagehide", () => {
    lost("Page closed or navigated");
    alive = false;
  });
  window.addEventListener("pageshow", () => {
    if (!alive) {
      alive = true;
      scan(true);
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.op === "scan") {
      scan(true);
      respond({ok: true});
      return false;
    }
    if (message.op === "cancel") {
      prepare = null;
      if (waiting) waiting.canceled = true;
      respond({ok: true});
      return false;
    }
    const fresh = adapter.getSessionIdentity();
    if (!matches(current, fresh) || fresh.chatId !== message.chatId) {
      respond({ok: false, reason: "Chat identity could not be verified"});
      return false;
    }
    if (message.op === "prepare") {
      if (fresh.input.value.trim() || fresh.input.disabled || fresh.input.readOnly || waiting) {
        respond({ok: false, reason: "Composer is busy or contains a manual draft"});
        return false;
      }
      let lines;
      try { lines = adapter.readMessages(fresh.messages); }
      catch (error) {
        respond({ok: false, reason: error.message});
        return false;
      }
      prepare = {key: crypto.randomUUID(), lines: JSON.stringify(lines), at: performance.now()};
      respond({ok: true, prepare: prepare.key, observed: lines.filter(line => !historical.has(line.dom_id)).map(line => line.dom_id)});
      return false;
    }
    if (message.op !== "send") return false;
    const grant = prepare;
    prepare = null;
    let rows;
    try { rows = adapter.readMessages(fresh.messages); }
    catch (error) {
      respond({ok: false, reason: error.message});
      return false;
    }
    const unchanged = JSON.stringify(rows) === grant?.lines;
    const permitted = () => !waiting?.canceled && Date.parse(message.deadline) > Date.now() && matches(fresh, adapter.getSessionIdentity());
    if (!grant || grant.key !== message.prepare || !unchanged || !permitted() || performance.now() - grant.at > 3500 || waiting) {
      respond({ok: false, reason: "The composer, transcript or send authorization changed"});
      return false;
    }
    waiting = {text: message.text, before: new Set(rows.map(line => line.dom_id)), done: respond,
      timeout: setTimeout(() => finish({ok: false, reason: "No matching outbound message appeared"}), 7500)};
    void adapter.sendMessage(fresh, message.text, permitted).then(sent => {
      if (sent) schedule();
      else finish({ok: false, reason: "The send authorization, button or input changed"});
    }).catch(() => finish({ok: false, reason: "The chat rejected the send action"}));
    return true;
  });

  scan(true);
})();
