const select = name => document.getElementById(name);
const status = select("status");
async function render() {
  const state = await chrome.runtime.sendMessage({op: "status"});
  status.textContent = state.localEmergency ? "Automation stopped on this device."
    : !state.connected ? "Backend disconnected."
    : state.remoteEmergency ? "Dashboard emergency stop is active."
    : "Connected · " + state.chats + " detected chats";
  select("reset").hidden = !state.localEmergency;
}
select("options").onclick = () => chrome.runtime.openOptionsPage();
select("stop").onclick = async () => {
  await chrome.runtime.sendMessage({op: "emergency"});
  await render();
};
select("reset").onclick = async () => {
  await chrome.runtime.sendMessage({op: "resetLocal"});
  await render();
};
await render();
