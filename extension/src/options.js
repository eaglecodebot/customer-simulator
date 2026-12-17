import {permissionPattern, serviceOrigin} from "./protocol.js";

const select = name => document.getElementById(name);
const status = select("status");
select("extension-id").textContent = chrome.runtime.id;
const current = await chrome.runtime.sendMessage({op: "status"});
select("backend").value = current.backend;
select("origin").value = current.chatOrigin;
if (current.connected) status.textContent = "Connected to the backend.";

select("pair").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  status.textContent = "Pairing Chrome…";
  try {
    const backend = serviceOrigin(select("backend").value.trim());
    const chatOrigin = serviceOrigin(select("origin").value.trim());
    const origins = [...new Set([permissionPattern(backend), permissionPattern(chatOrigin)])];
    if (!await chrome.permissions.request({origins})) throw new Error("Chrome access was declined.");
    const result = await chrome.runtime.sendMessage({
      op: "pair", backend, chatOrigin, code: select("code").value.trim(), label: select("label").value.trim(),
    });
    if (!result.ok) throw new Error(result.error || "Unable to pair.");
    select("code").value = "";
    status.textContent = "Paired. Open the authorized QA chat, then check Browser sessions in your dashboard.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
