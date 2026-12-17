(() => {
  if (globalThis.simulatorChatAdapter) return;
  const ROOT = '[data-qa-chat][data-qa-authorized="true"]';
  const ID = /^[A-Za-z0-9_.:-]{1,160}$/;
  const text = value => value.replace(/\s+/g, " ").trim();
  const singleton = (parent, selector) => {
    const matches = parent.querySelectorAll(selector);
    return matches.length === 1 ? matches[0] : null;
  };

  class FirstPartyChatAdapter {
    detectChat() {
      return singleton(document, ROOT);
    }

    identifyConversation(root) {
      const value = root?.getAttribute("data-qa-conversation-id");
      return value && ID.test(value) ? value : null;
    }

    getSessionIdentity() {
      const root = this.detectChat();
      const chatId = this.identifyConversation(root);
      const messages = root && singleton(root, "[data-qa-messages]");
      const input = this.locateInput(root);
      const send = root && singleton(root, "button[data-qa-send]");
      return chatId && messages && input && send ? {root, chatId, messages, input, send} : null;
    }

    locateInput(root) {
      return root && singleton(root, 'textarea[data-qa-input], input[data-qa-input][type="text"]');
    }

    readMessages(messages) {
      const seen = new Set();
      return [...messages.querySelectorAll("[data-qa-message-id][data-qa-sender]")].map(node => {
        const domId = node.getAttribute("data-qa-message-id");
        const sender = node.getAttribute("data-qa-sender");
        const body = singleton(node, "[data-qa-text]");
        const message = body && text(body.textContent);
        if (!ID.test(domId) || !["support", "customer"].includes(sender) || !message || message.length > 4500) return null;
        if (seen.has(domId)) throw new Error("Chat reused a message identifier");
        seen.add(domId);
        return {dom_id: domId, sender, text: message};
      }).filter(Boolean).slice(-60);
    }

    observeNewMessages(root, callback) {
      const observer = new MutationObserver(callback);
      observer.observe(root, {childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["data-qa-chat", "data-qa-conversation-id", "data-qa-authorized",
          "data-qa-message-id", "data-qa-sender", "data-qa-input", "data-qa-send", "data-qa-messages", "data-qa-text"]});
      return observer;
    }

    async sendMessage(identity, reply, authorize) {
      const {input, send} = identity;
      if (!authorize() || input.disabled || input.readOnly || input.value.trim() || !input.isConnected || !send.isConnected) {
        return false;
      }
      const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
      setter.call(input, reply);
      input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true, inputType: "insertText", data: reply}));
      if (send.disabled) {
        await Promise.resolve();
        if (send.disabled) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (!authorize() || !input.isConnected || !send.isConnected || send.disabled || input.value !== reply) {
        if (input.isConnected && input.value === reply) {
          setter.call(input, "");
          input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true, inputType: "deleteContentBackward"}));
        }
        return false;
      }
      send.click();
      return true;
    }

    verifyMessageSent(lines, before, reply) {
      return lines.find(line => !before.has(line.dom_id) && line.sender === "customer" && line.text === text(reply));
    }
  }

  globalThis.simulatorChatAdapter = new FirstPartyChatAdapter();
})();
