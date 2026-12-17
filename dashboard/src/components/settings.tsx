"use client";

import {useState} from "react";
import {Copy, Laptop, PlugZap} from "lucide-react";
import {api, time} from "@/lib/api";
import type {Controls, Device} from "@/lib/types";
import {Empty, Field, Panel, Pending, Status, useData, type Changed, type Notify} from "./common";

export function Settings({revision, changed, notify}: {revision: number; changed: Changed; notify: Notify}) {
  const settings = useData<Controls>("/settings", revision, notify);
  const devices = useData<Device[]>("/devices", revision, notify);
  const [pair, setPair] = useState<{code: string; expires_at: string}>();
  const [limit, setLimit] = useState<number>();
  async function run(operation: () => Promise<unknown>, message?: string) {
    try {await operation(); changed(); if (message) notify(message);}
    catch (error) {notify((error as Error).message, true);}
  }
  return <div className="stack">
    <Panel title="Chrome pairing" action={<button className="primary" onClick={() =>
      void run(async () => setPair(await api("/devices/pair-code", "POST")))}><PlugZap size={16}/> Generate pairing code</button>}>
      <div className="form">
        <p className="help">Load the extension in Chrome. Open its connection settings and enter the backend address, authorized QA chat origin, and pairing code.</p>
        {pair && <div className="pair-box"><div><strong>{pair.code}</strong><small>Expires {time(pair.expires_at)}</small></div>
          <button className="secondary" onClick={() => void navigator.clipboard.writeText(pair.code)
            .then(() => notify("Pairing code copied.")).catch(() => notify("Select the pairing code to copy it.", true))}><Copy size={15}/> Copy</button></div>}
        {settings && <div className="definitions"><div><span>Authorized QA origins</span><strong>{settings.qa_origins.join(", ")}</strong></div>
          <div><span>Allowed extension ID</span><strong>{settings.extension_id || "Any unpacked extension in local development"}</strong></div></div>}
      </div>
      {!devices ? <Pending/> : !devices.length ? <Empty><Laptop size={20}/> No paired devices.</Empty> :
        <div className="table-scroll"><table><thead><tr><th>Device</th><th>Connection</th><th>Last heartbeat</th><th/></tr></thead>
          <tbody>{devices.map(device => <tr key={device.device_id}><td><strong>{device.label}</strong><small>{device.device_id}</small></td>
            <td><Status value={device.authentication_status === "revoked" ? "revoked" : device.connection_status}/></td>
            <td>{time(device.last_heartbeat)}</td><td><button className="text-danger" disabled={device.authentication_status === "revoked"} onClick={() => {
              if (confirm("Revoke access for " + device.label + "?")) void run(() => api("/devices/" + device.device_id, "DELETE"), "Device revoked.");
            }}>Revoke</button></td></tr>)}</tbody></table></div>}
    </Panel>
    <Panel title="Session controls">
      {settings && <form className="form" onSubmit={event => {
        event.preventDefault(); void run(() => api("/settings", "PUT", {max_active_sessions: limit ?? settings.max_active_sessions}), "Session limit saved.");
      }}>
        <Field label="Maximum simultaneous sessions"><input type="number" min={1} max={32} required
          value={limit ?? settings.max_active_sessions} onChange={event => setLimit(Number(event.target.value))}/></Field>
        <button className="primary">Save limit</button>
        {settings.emergency && <button type="button" className="secondary"
          onClick={() => void run(() => api("/settings/emergency/reset", "POST"), "Emergency stop cleared. Resume sessions individually when ready.")}>
          Clear emergency stop</button>}
      </form>}
    </Panel>
  </div>;
}
