export const id = () => crypto.randomUUID().replaceAll("-", "");

export function serviceOrigin(value, dev = true) {
  const parsed = new URL(value);
  const loopback = ["127.0.0.1", "localhost"].includes(parsed.hostname);
  if ((parsed.protocol !== "https:" && !(dev && loopback && parsed.protocol === "http:")) ||
      parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Enter an HTTPS origin, or a local loopback address for testing.");
  }
  return parsed.origin;
}

export function permissionPattern(origin) {
  const {protocol, hostname} = new URL(origin);
  return protocol + "//" + hostname + "/*";
}

export function sameIdentity(left, right) {
  return left && right &&
    ["tab_id", "window_id", "document_id", "origin", "chat_id", "adapter"].every(field => left[field] === right[field]);
}

export function canCommit(packet, binding, safe, attempted, clock = Date.now()) {
  return Boolean(safe && binding?.active && sameIdentity(packet.identity, binding.identity) &&
    packet.session_id === binding.session_id && packet.conversation_id === binding.conversation_id &&
    packet.revision === binding.revision && !attempted && Date.parse(packet.deadline) > clock);
}

export const socketURL = origin => origin.replace(/^http/, "ws") + "/v1/device/ws";
