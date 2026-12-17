"use client";

import {useState, type FormEvent} from "react";
import {CirclePlay, ClipboardList, Copy, Monitor, Radio} from "lucide-react";
import {api, label} from "@/lib/api";
import type {Provider, Scenario, ScenarioInput, Session} from "@/lib/types";
import {Create, Drawer, Empty, Field, Panel, Pending, Status, Toggle, useData, type Changed, type Notify} from "./common";

type Props = {revision: number; changed: Changed; notify: Notify};
type BatchMode = "independent" | "individual" | "campaign";

const initial: ScenarioInput = {
  name: "", natural_language_instruction: "", customer_personality: "Derive from the instruction",
  desired_outcome: "", known_facts: [], language: "English", frustration: 2, response_delay: 1,
  max_duration_minutes: 20, max_messages: 20, allow_escalation: true, accept_alternatives: true,
  approval_every_message: false, provider_id: null,
};

function scenarioInput(scenario?: Scenario): ScenarioInput {
  return scenario ? Object.fromEntries(Object.keys(initial).map(key => [key, scenario[key as keyof ScenarioInput]])) as ScenarioInput : {...initial};
}

function ScenarioForm({scenario, providers, changed, notify, close}: {
  scenario?: Scenario; providers: Provider[]; changed: Changed; notify: Notify; close: () => void;
}) {
  const [value, set] = useState(scenarioInput(scenario));
  const [facts, setFacts] = useState(value.known_facts.join("\n"));
  const [busy, setBusy] = useState(false);
  const change = <K extends keyof ScenarioInput>(field: K, next: ScenarioInput[K]) =>
    set(previous => ({...previous, [field]: next}));
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api(scenario ? "/scenarios/" + scenario.scenario_id : "/scenarios", scenario ? "PUT" : "POST",
        {...value, known_facts: facts.split("\n").map(line => line.trim()).filter(Boolean)});
      changed(); notify("Scenario saved."); close();
    } catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
  }
  return <Drawer title={scenario ? "Edit customer scenario" : "New customer scenario"} close={close}>
    <form className="form" onSubmit={save}>
      <Field label="Scenario name"><input required maxLength={120} value={value.name} onChange={event => change("name", event.target.value)}/></Field>
      <Field label="What should the customer do?"><textarea required rows={6} maxLength={4500} value={value.natural_language_instruction}
        onChange={event => change("natural_language_instruction", event.target.value)}
        placeholder="I can’t find the export option. Ask support where it is and which file types are available."/></Field>
      <Field label="Desired outcome (optional)"><input maxLength={500} value={value.desired_outcome} onChange={event => change("desired_outcome", event.target.value)}/></Field>
      <Field label="Known facts (one per line)"><textarea value={facts} rows={3} onChange={event => setFacts(event.target.value)}
        placeholder="I am using the test workspace."/></Field>
      <div className="form-grid">
        <Field label="Personality"><input required maxLength={120} value={value.customer_personality}
          onChange={event => change("customer_personality", event.target.value)}/></Field>
        <Field label="Language"><input required maxLength={120} value={value.language} onChange={event => change("language", event.target.value)}/></Field>
        {([["frustration", "Frustration level (1–5)", 1, 5, 1], ["response_delay", "Response delay (seconds)", 0, 120, 0.1],
          ["max_duration_minutes", "Maximum minutes", 1, 180, 1], ["max_messages", "Maximum customer messages", 1, 60, 1]] as const)
          .map(([key, name, min, max, step]) => <Field key={key} label={name}><input type="number" required value={value[key]} min={min} max={max}
            step={step} onChange={event => change(key, Number(event.target.value))}/></Field>)}
      </div>
      <Field label="Preferred provider"><select value={value.provider_id || ""} onChange={event => change("provider_id", event.target.value || null)}>
        <option value="">Use provider priority</option>{providers.map(provider => <option key={provider.provider_id} value={provider.provider_id}>
          {provider.provider_name}</option>)}</select></Field>
      <Toggle label="Allow escalation" value={value.allow_escalation} set={value => change("allow_escalation", value)}/>
      <Toggle label="Accept alternative resolutions" value={value.accept_alternatives} set={value => change("accept_alternatives", value)}/>
      <Toggle label="Require approval for every message" value={value.approval_every_message} set={value => change("approval_every_message", value)}/>
      <div className="form-actions"><button className="primary" disabled={busy}>Save scenario</button></div>
    </form>
  </Drawer>;
}

function AttendedDraftForm({scenario, notify, close}: {scenario: Scenario; notify: Notify; close: () => void}) {
  const [stage, setStage] = useState<"intake" | "agent">("intake");
  const [supportMessage, setSupportMessage] = useState("");
  const [notes, setNotes] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!supportMessage.trim() || busy) return;
    setBusy(true);
    setReply("");
    try {
      const result = await api<{reply: string}>("/scenarios/" + scenario.scenario_id + "/attended-draft", "POST", {
        stage, support_message: supportMessage.trim(), customer_notes: notes.trim(),
      });
      setReply(result.reply);
    } catch (error) {
      notify((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  return <Drawer title={"Draft reply · " + scenario.name} close={close}>
    <form className="form" onSubmit={generate}>
      <Field label="Chat stage"><select value={stage} disabled={busy} onChange={event => {
        setStage(event.target.value as typeof stage);
        setReply("");
      }}>
        <option value="intake">Support bot or waiting for an agent</option>
        <option value="agent">I confirmed that a human agent joined</option>
      </select></Field>
      <Field label="Latest support message"><textarea required rows={4} maxLength={4500} disabled={busy}
        value={supportMessage} placeholder="Paste the latest message from the chat"
        onChange={event => {setSupportMessage(event.target.value); setReply("");}}/></Field>
      <Field label="Confirmed details or earlier messages (optional)"><textarea rows={3} maxLength={3500} disabled={busy}
        value={notes} placeholder="Add facts the draft can safely use"
        onChange={event => {setNotes(event.target.value); setReply("");}}/></Field>
      <p className="help">Your configured AI provider receives the pasted text. Leave out passwords, codes and payment details.</p>
      <div className="form-actions"><button className="primary" disabled={busy || !supportMessage.trim()}>
        {busy ? "Drafting…" : "Generate draft"}
      </button></div>
      {reply && <>
        <Field label="Review or edit the draft"><textarea rows={5} value={reply} onChange={event => setReply(event.target.value)}/></Field>
        <div className="form-actions"><button type="button" className="secondary" disabled={!reply.trim()} onClick={async () => {
          try {await navigator.clipboard.writeText(reply.trim()); notify("Draft copied.");}
          catch {notify("Select and copy the draft from the box.", true);}
        }}><Copy size={15}/> Copy reply</button></div>
      </>}
    </form>
  </Drawer>;
}

export function Simulator({revision, changed, notify}: Props) {
  const scenarios = useData<Scenario[]>("/scenarios", revision, notify);
  const sessions = useData<Session[]>("/sessions", revision, notify);
  const providers = useData<Provider[]>("/providers", revision, notify);
  const [edit, setEdit] = useState<Scenario | "new">();
  const [draftFor, setDraftFor] = useState<Scenario>();
  const [mode, setMode] = useState<BatchMode>("independent");
  const [scenarioId, setScenarioId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [assignment, setAssignment] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const eligible = sessions?.filter(session => session.available && ["discovered", "completed", "stopped", "failed"].includes(session.status)) || [];
  async function launch(event: FormEvent) {
    event.preventDefault();
    if (!selected.length) {notify("Select at least one chat window.", true); return;}
    setBusy(true);
    try {
      const requests = selected.filter(value => eligible.some(session => session.session_id === value));
      if (!requests.length) {notify("The selected chats are no longer available.", true); return;}
      const items = await api<{status?: string; error?: string}[]>("/sessions/batch", "POST", {
        action: "start", mode, session_ids: requests, scenario_id: mode === "individual" ? null : scenarioId,
        assignments: mode === "individual" ? Object.fromEntries(requests.filter(value => assignment[value]).map(value => [value, assignment[value]])) : {},
      });
      notify(items.find(item => item.error)?.error || `Started ${items.length} simulation(s).`, items.some(item => item.error));
      changed(); setSelected([]);
    } catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
  }
  async function remove(scenario: Scenario) {
    if (!confirm("Delete the saved scenario " + scenario.name + "?")) return;
    try {await api("/scenarios/" + scenario.scenario_id, "DELETE"); changed(); notify("Scenario deleted.");}
    catch (error) {notify((error as Error).message, true);}
  }
  return <div className="stack">
    <Panel title="Saved scenarios" action={<Create onClick={() => setEdit("new")}>New scenario</Create>}>
      {!scenarios ? <Pending/> : !scenarios.length ? <Empty><ClipboardList size={20}/> Create your first customer scenario.</Empty> :
      <div className="scenario-grid">{scenarios.map(scenario => <article key={scenario.scenario_id}>
        <div><h3>{scenario.name}</h3><p>{scenario.natural_language_instruction}</p></div>
        <small>{scenario.language} · {scenario.max_messages} messages · {scenario.max_duration_minutes} min</small>
        <div className="row-actions"><button onClick={() => {setMode("independent"); setScenarioId(scenario.scenario_id);}}>Select</button>
          <button onClick={() => setDraftFor(scenario)}>Draft reply</button>
          <button onClick={() => setEdit(scenario)}>Edit</button><button className="text-danger" onClick={() => void remove(scenario)}>Delete</button></div>
      </article>)}</div>}
    </Panel>
    <Panel title="Launch a simulation">
      <form className="form" onSubmit={launch}>
        <div className="form-grid">
          <Field label="Simulation mode"><select value={mode} onChange={event => setMode(event.target.value as BatchMode)}>
            <option value="independent">Independent</option><option value="individual">Individual</option><option value="campaign">Campaign</option>
          </select></Field>
          {mode !== "individual" && <Field label="Scenario"><select required value={scenarioId} onChange={event => setScenarioId(event.target.value)}>
            <option value="">Choose a scenario</option>{scenarios?.map(item => <option value={item.scenario_id} key={item.scenario_id}>{item.name}</option>)}
          </select></Field>}
        </div>
        {!eligible.length ? <Empty><Monitor size={19}/> No chat windows ready. Open authorized chats in paired Chrome.</Empty> :
          <div className="chat-pick"><Toggle label="Select all available chats" value={eligible.every(session => selected.includes(session.session_id))}
            set={value => setSelected(value ? eligible.map(session => session.session_id) : [])}/>{eligible.map(session => <div className="chat-pick-row" key={session.session_id}>
            <Toggle label={session.chat_id + " · Window " + session.browser_window_id} value={selected.includes(session.session_id)}
              set={value => setSelected(previous => value ? [...previous, session.session_id] : previous.filter(id => id !== session.session_id))}/>
            {mode === "individual" && selected.includes(session.session_id) &&
              <select aria-label={"Scenario for " + session.chat_id} required value={assignment[session.session_id] || ""} onChange={event =>
                setAssignment(previous => ({...previous, [session.session_id]: event.target.value}))}>
                <option value="">Choose a scenario</option>
                {scenarios?.map(item => <option value={item.scenario_id} key={item.scenario_id}>{item.name}</option>)}
              </select>}
          </div>)}</div>}
        <div className="form-actions"><button className="primary" disabled={busy || !eligible.length}><CirclePlay size={16}/> Start selected chats</button></div>
      </form>
    </Panel>
    {edit && <ScenarioForm scenario={edit === "new" ? undefined : edit} providers={providers || []}
      changed={changed} notify={notify} close={() => setEdit(undefined)}/>}
    {draftFor && <AttendedDraftForm scenario={draftFor} notify={notify} close={() => setDraftFor(undefined)}/>}
  </div>;
}

export function Sessions({revision, changed, notify, openRun, launch}: Props & {openRun: (id: string) => void; launch: () => void}) {
  const sessions = useData<Session[]>("/sessions", revision, notify);
  const scenarios = useData<Scenario[]>("/scenarios", revision, notify);
  const [actionFor, setActionFor] = useState<{session: Session; action: string}>();
  const [scenario, setScenario] = useState("");
  const [instruction, setInstruction] = useState("");
  const [personality, setPersonality] = useState("");
  const [delay, setDelay] = useState("");
  const [busy, setBusy] = useState(false);
  async function action(session: Session, action: string, scenarioID?: string) {
    setBusy(true);
    try {
      await api("/sessions/" + session.session_id + "/action", "POST", {action, scenario_id: scenarioID || null});
      changed(); setActionFor(undefined); notify(label(action) + " applied.");
    } catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
  }
  async function bulk(action: string) {
    setBusy(true);
    try {
      const results = await api<{error?: string}[]>("/sessions/batch", "POST", {action});
      const errors = results.filter(item => item.error);
      notify(errors.length ? `${errors.length} session(s) skipped. ${errors[0].error}` : `${results.length} session(s) updated.`, !!errors.length);
      changed();
    } catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
  }
  function choose(session: Session, action: string) {
    setScenario(session.scenario_id || ""); setInstruction(""); setPersonality(""); setDelay(""); setActionFor({session, action});
  }
  return <Panel title="Detected chat windows" action={<div className="row-actions">
    <button onClick={launch}><CirclePlay size={15}/> Start all…</button>
    {["pause", "resume", "stop"].map(item => <button key={item} disabled={busy} onClick={() => void bulk(item)}>{label(item)} all</button>)}
  </div>}>
    {!sessions ? <Pending/> : !sessions.length ? <Empty><Radio size={18}/> Pair Chrome in System settings, then open a QA chat.</Empty> :
    <div className="table-scroll"><table><thead><tr><th>Chat</th><th>Window / Tab</th><th>Session</th><th>Scenario</th><th>Actions</th></tr></thead><tbody>
      {sessions.map(session => {
        const hasRun = !["discovered", "stopped", "failed", "completed"].includes(session.status);
        return <tr key={session.session_id}><td><strong>{session.chat_id}</strong><small>{session.origin} · {session.available ? "Detected" : "Unavailable"}</small></td>
          <td>{session.browser_window_id} / {session.browser_tab_id}</td><td><Status value={session.status}/><small>{session.reason}</small></td>
          <td>{scenarios?.find(item => item.scenario_id === session.scenario_id)?.name || "—"}</td>
          <td><div className="row-actions">
            {!hasRun && <button disabled={!session.available} onClick={() => choose(session, "start")}>Start</button>}
            {hasRun && <>
              {["active", "approval"].includes(session.status) && <button disabled={busy} onClick={() => void action(session, "pause")}>Pause</button>}
              {["paused", "takeover"].includes(session.status) && <button disabled={busy || !session.available} onClick={() => void action(session, "resume")}>Resume</button>}
              <button disabled={busy} onClick={() => void action(session, "takeover")}>Take over</button>
              <button disabled={busy} onClick={() => void action(session, "stop")}>Stop</button>
              <button onClick={() => choose(session, "update")}>Edit instructions</button>
            </>}
            {session.conversation_id && <>
              <button disabled={!session.available} onClick={() => choose(session, "restart")}>Restart</button>
              <button onClick={() => openRun(session.conversation_id)}>Transcript</button>
            </>}
          </div></td></tr>;
      })}</tbody></table></div>}
    {actionFor && <Drawer title={label(actionFor.action) + " · " + actionFor.session.chat_id} close={() => setActionFor(undefined)}>
      <form className="form" onSubmit={async event => {
        event.preventDefault();
        if (actionFor.action !== "update") {await action(actionFor.session, actionFor.action, scenario); return;}
        setBusy(true);
        try {
          const body = {scenario_id: scenario && scenario !== actionFor.session.scenario_id ? scenario : undefined,
            natural_language_instruction: instruction.trim() || undefined, customer_personality: personality.trim() || undefined,
            response_delay: delay !== "" ? Number(delay) : undefined};
          await api("/sessions/" + actionFor.session.session_id, "PATCH", body);
          changed(); setActionFor(undefined); notify("Instructions updated.");
        } catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
      }}>
        <Field label="Scenario"><select value={scenario} required={actionFor.action !== "update"} onChange={event => setScenario(event.target.value)}>
          <option value="">Choose a scenario</option>{scenarios?.map(item => <option value={item.scenario_id} key={item.scenario_id}>{item.name}</option>)}
        </select></Field>
        {actionFor.action === "update" && <>
          <Field label="Updated instruction"><textarea rows={5} value={instruction} maxLength={4500} onChange={event => setInstruction(event.target.value)}/></Field>
          <Field label="Updated personality"><input value={personality} maxLength={120} onChange={event => setPersonality(event.target.value)}/></Field>
          <Field label="Response delay (seconds)"><input type="number" value={delay} min={0} max={120} step={0.1} onChange={event => setDelay(event.target.value)}/></Field>
        </>}
        <button className="primary" disabled={busy}>{label(actionFor.action)}</button>
      </form>
    </Drawer>}
  </Panel>;
}
