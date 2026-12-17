// Appended to a temporary copy of the service worker by test_native_chrome.py.
const native = /* NATIVE_TEST_CONFIG */ null;
const nativeWindows = [];
async function nativeReport(details) {
  await fetch(native.backend + "/__native/report", {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(details),
  });
}
async function setSupportReply(tabId, reply) {
  const [result] = await chrome.scripting.executeScript({
    target: {tabId}, func: value => {
      const input = document.querySelector('input[aria-label="Support reply"]');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, value);
      input.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText", data: value}));
      return new Promise(resolve => setTimeout(() => {
        const button = input.form.querySelector("button");
        if (button.disabled) {resolve(false); return;}
        button.click();
        resolve(true);
      }, 0));
    }, args: [reply],
  });
  return result?.result;
}
async function nativeTest() {
  await ready;
  for (let index = 0; index < 4; index++) {
    const win = await chrome.windows.create({
      url: native.origin + "/qa/native-" + index, width: 400, height: 340, focused: false,
    });
    nativeWindows.push({windowId: win.id, tabId: win.tabs[0].id});
  }
  await nativeReport({stage: "windows", windows: nativeWindows});
  for (const win of nativeWindows) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await chrome.tabs.get(win.tabId)).status === "complete") break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  await fromUI({
    op: "pair", backend: native.backend, chatOrigin: native.origin, code: native.code, label: "Native Chrome test",
  });
  await nativeReport({stage: "paired"});
  let last = "";
  while (true) {
    const {action} = await (await fetch(native.backend + "/__native/command", {cache: "no-store"})).json();
    if (action && action !== last) {
      last = action;
      if (action === "reply") {
        const results = await Promise.all(nativeWindows.map((win, index) =>
          setSupportReply(win.tabId, "Export now works in window " + index + ".")));
        await nativeReport({stage: "support_reply", results});
      }
      if (action === "switch") {
        await chrome.tabs.create({windowId: nativeWindows[0].windowId, url: "about:blank", active: true});
        await nativeReport({stage: "switched"});
      }
      if (action === "stop") {
        await fromUI({op: "emergency"});
        await nativeReport({stage: "local_stop"});
      }
      if (action === "count") {
        const results = await Promise.all(nativeWindows.map(async win => {
          const [result] = await chrome.scripting.executeScript({
            target: {tabId: win.tabId}, func: () => [...document.querySelectorAll('[data-qa-sender="customer"] [data-qa-text]')]
              .map(node => node.textContent),
          });
          return result.result;
        }));
        await nativeReport({stage: "dom_customer_messages", results});
      }
    }
    await new Promise(resolve => setTimeout(resolve, 175));
  }
}
void nativeTest().catch(error => nativeReport({stage: "error", error: error.message}).catch(() => {}));
