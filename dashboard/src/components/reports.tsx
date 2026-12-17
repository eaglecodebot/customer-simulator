"use client";

import {useMemo, useState} from "react";
import {Activity, ArrowUpRight, BarChart3, Download, Laptop, LifeBuoy, MessagesSquare, Search, TriangleAlert, Zap} from "lucide-react";
import {api, label, time} from "@/lib/api";
import type {Conversation, Evaluation, Message, Overview as OverviewData, Scenario} from "@/lib/types";
import {Drawer, Empty, Field, Panel, Pending, Status, useData, type Changed, type Notify} from "./common";

type Props = {revision: number; notify: Notify};
type OpenRun = (id: string) => void;

export function Overview({data, openRun}: {data?: OverviewData; openRun: OpenRun}) {
  if (!data) return <Pending/>;
  const counts = [
    {title: "Connected devices", value: data.connected_devices, description: "Chrome installations online", icon: Laptop},
    {title: "Active sessions", value: data.states.active || 0,
      description: `${(data.states.paused || 0) + (data.states.approval || 0)} paused or awaiting approval`, icon: Activity},
    {title: "Completed simulations", value: data.completed, description: `${data.failed} failed`, icon: MessagesSquare},
    {title: "API requests today", value: data.usage.requests || 0, description: `${data.usage.fallback_events || 0} fallback events`, icon: Zap},
  ];
  const totalTokens = (data.usage.input_tokens || 0) + (data.usage.output_tokens || 0);
  return <div className="stack">
    <div className="metric-grid">{counts.map(({title, value, description, icon: Icon}) => <article className="metric" key={title}>
      <div className="metric-head"><span>{title}</span><div className="metric-icon"><Icon size={18}/></div></div>
      <strong>{value.toLocaleString()}</strong><p>{description}</p>
    </article>)}</div>
    <div className="two-columns">
      <Panel title="AI usage today" action={<span className="quiet">UTC</span>}>
        <div className="summary"><div><p>Last used provider</p><strong>{data.active_provider || "No provider used yet"}</strong></div>
          <div><p>Total tokens</p><strong>{totalTokens.toLocaleString()}</strong></div></div>
        <div className="breakdown">
          {[["Input tokens", data.usage.input_tokens || 0], ["Output tokens", data.usage.output_tokens || 0]].map(([name, value]) =>
            <div key={name}><span>{name}</span><progress max={Math.max(totalTokens, 1)} value={value}/><strong>{value.toLocaleString()}</strong></div>)}
        </div>
      </Panel>
      <Panel title="Recent system errors">
        {!data.errors.length ? <Empty><LifeBuoy size={20}/> No recent errors recorded.</Empty> :
          <ul className="feed">{data.errors.map(item => <li key={item.event_id}><TriangleAlert size={17}/><div><strong>{label(item.error_details)}</strong>
            <small>{label(item.event_type)} · {time(item.timestamp)}</small></div></li>)}</ul>}
      </Panel>
    </div>
    <Panel title="Recent conversations">
      {!data.recent.length ? <Empty><MessagesSquare size={20}/> Conversations appear here after you start a simulation.</Empty> :
        <div className="table-scroll"><table><thead><tr><th>Objective</th><th>Started</th><th>Session status</th><th>Resolution</th><th/></tr></thead>
          <tbody>{data.recent.map(run => <tr key={run.conversation_id}>
            <td><strong>{run.customer_objective || "Objective being derived"}</strong></td><td>{time(run.start_time)}</td>
            <td><Status value={run.status}/></td><td><Status value={run.resolution_status}/></td>
            <td><button className="secondary" onClick={() => openRun(run.conversation_id)}>Open <ArrowUpRight size={14}/></button></td>
          </tr>)}</tbody></table></div>}
    </Panel>
  </div>;
}

export function Logs({revision, notify, openRun}: Props & {openRun: OpenRun}) {
  const [search, setSearch] = useState("");
  const [scenario, setScenario] = useState("");
  const [resolution, setResolution] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const scenarios = useData<Scenario[]>("/scenarios", revision, notify);
  const list = useData<{items: Conversation[]; total: number; limit: number}>("/conversations?page=" + page + query, revision, notify);
  function filter() {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (scenario) params.set("scenario_id", scenario);
    if (resolution) params.set("resolution", resolution);
    if (start) params.set("start", new Date(start + "T00:00:00").toISOString());
    if (end) {
      const through = new Date(end + "T00:00:00");
      through.setDate(through.getDate() + 1);
      params.set("end", through.toISOString());
    }
    setPage(1); setQuery(params.size ? "&" + params.toString() : "");
  }
  return <Panel title="Conversation history">
    <form className="filters" onSubmit={event => {event.preventDefault(); filter();}}>
      <Field label="Search"><input value={search} maxLength={120} onChange={event => setSearch(event.target.value)} placeholder="Objective, scenario, or ID"/></Field>
      <Field label="Scenario"><select value={scenario} onChange={event => setScenario(event.target.value)}>
        <option value="">All scenarios</option>{scenarios?.map(item => <option key={item.scenario_id} value={item.scenario_id}>{item.name}</option>)}
      </select></Field>
      <Field label="Resolution"><select value={resolution} onChange={event => setResolution(event.target.value)}>
        <option value="">Any resolution</option>{["open", "resolved", "partial", "unresolved"].map(item => <option key={item} value={item}>{label(item)}</option>)}
      </select></Field>
      <Field label="From"><input type="date" value={start} onChange={event => setStart(event.target.value)}/></Field>
      <Field label="Through"><input type="date" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)}/></Field>
      <button className="secondary"><Search size={15}/> Filter</button>
    </form>
    {!list ? <Pending/> : !list.items.length ? <Empty>No conversations match this view.</Empty> :
      <div className="table-scroll"><table><thead><tr><th>Scenario</th><th>Started</th><th>Status</th><th>Resolution</th><th>Messages</th><th/></tr></thead>
        <tbody>{list.items.map(run => <tr key={run.conversation_id}>
          <td><strong>{run.scenario?.name || "Customer simulation"}</strong><small>{run.customer_objective || run.conversation_id}</small></td>
          <td>{time(run.start_time)}{run.end_time && <small>Ended {time(run.end_time)}</small>}</td>
          <td><Status value={run.status}/></td><td><Status value={run.resolution_status}/></td><td>{run.message_count ?? 0}</td>
          <td><button className="secondary" onClick={() => openRun(run.conversation_id)}>View <ArrowUpRight size={14}/></button></td>
        </tr>)}</tbody>
      </table></div>}
    {list && list.total > list.limit && <div className="pagination"><button className="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.ceil(list.total / list.limit)}</span>
      <button className="secondary" disabled={page * list.limit >= list.total} onClick={() => setPage(page + 1)}>Next</button></div>}
  </Panel>;
}

function EvaluationDetails({evaluation}: {evaluation: Evaluation}) {
  return <div className="evaluation">
    <div className="evaluation-title"><strong>AI evaluation</strong><span>{evaluation.overall_score ?? "—"} / 5</span></div>
    <p>{evaluation.evaluation_summary}</p>
    {([["Strengths", evaluation.strengths], ["Weaknesses", evaluation.weaknesses],
      ["Missed opportunities", evaluation.missed_opportunities], ["Coaching suggestions", evaluation.coaching_suggestions]] as const)
      .map(([title, items]) => items.length > 0 && <div key={title}><h3>{title}</h3><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>)}
    <div className="evaluation-scores">{Object.entries(evaluation.scores).map(([key, score]) =>
      <div key={key}><span>{label(key)}</span><strong>{score ?? "—"}</strong></div>)}</div>
  </div>;
}

export function RunDrawer({id, revision, changed, notify, close}: Props & {id: string; changed: Changed; close: () => void}) {
  const path = "/conversations/" + id;
  const run = useData<Conversation>(path, revision, notify);
  const latest = useData<{items: Message[]; before: number | null}>(path + "/messages", revision, notify);
  const [older, setOlder] = useState<Message[]>([]);
  const [cursor, setCursor] = useState<number | null>();
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => {
    const combined = new Map([...older, ...(latest?.items || [])].map(item => [item.sequence_number, item]));
    return [...combined.values()].sort((a, b) => a.sequence_number - b.sequence_number);
  }, [older, latest]);
  const previous = cursor === undefined ? latest?.before : cursor;
  async function runRequest(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    try {await action(); changed(); done?.();}
    catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
  }
  function review(message: Message, approve: boolean) {
    if (!run) return;
    void runRequest(() => api("/sessions/" + run.session_id + "/drafts/" + message.message_id, "POST", {approve}));
  }
  async function loadPrevious() {
    if (!previous) return;
    await runRequest(async () => {
      const page = await api<{items: Message[]; before: number | null}>(path + "/messages?before=" + previous);
      setOlder(items => [...page.items, ...items]); setCursor(page.before);
    });
  }
  return <Drawer title={run?.scenario?.name || "Conversation transcript"} close={close}>
    {!run || !latest ? <Pending/> : <div className="form stack">
      <div className="run-summary"><div><strong>{run.customer_objective || "Customer simulation"}</strong><small>{time(run.start_time)} · {run.conversation_id}</small></div>
        <Status value={run.status}/><Status value={run.resolution_status}/></div>
      {run.resolution_evidence && <blockquote>“{run.resolution_evidence.quote}” <small>Support message {run.resolution_evidence.sequence}</small></blockquote>}
      <div className="row-actions">
        {(["csv", "json"] as const).map(kind => <a className="secondary" key={kind} href={"/api" + path + "/export/" + kind}>
          <Download size={14}/> {kind.toUpperCase()}</a>)}
        {!run.end_time && <button disabled={busy} onClick={() => void runRequest(() =>
          api("/sessions/" + run.session_id + "/refresh", "POST"))}>Refresh from Chrome</button>}
        {run.end_time && <button disabled={busy} onClick={() => void runRequest(() => api(path + "/evaluation", "POST"))}>Evaluate</button>}
        {run.end_time && <button className="text-danger" disabled={busy} onClick={() => {
          if (confirm("Permanently delete this transcript and evaluation?")) void runRequest(() => api(path, "DELETE"), close);
        }}>Delete conversation</button>}
      </div>
      {previous && <button className="secondary" disabled={busy} onClick={() => void loadPrevious()}>Load earlier messages</button>}
      {!rows.length && <Empty>No messages recorded yet.</Empty>}
      <div className="transcript">{rows.map(message => <article key={message.message_id} className={message.sender === "customer" ? "customer" : ""}>
        <header><strong>{message.sender === "customer" ? "Customer" : "Support"}</strong><span>{time(message.timestamp)}</span></header>
        <p>{message.message_text}</p><small>#{message.sequence_number} · {label(message.delivery_status)}
          {message.model_id ? " · " + message.model_id : ""}</small>
        {["approval", "uncertain"].includes(message.delivery_status) && !run.end_time && <div className="row-actions">
          <button disabled={busy} className="primary" onClick={() => review(message, true)}>
            {message.delivery_status === "approval" ? "Approve and send" : "Confirm delivered"}</button>
          <button disabled={busy} onClick={() => review(message, false)}>{message.delivery_status === "approval" ? "Reject draft" : "Dismiss send"}</button>
        </div>}
      </article>)}</div>
      {run.evaluation ? <EvaluationDetails evaluation={run.evaluation}/> :
        run.end_time && <p className="help">Evaluation {label(run.evaluation_status).toLowerCase()}
          {run.evaluation_error && " · " + label(run.evaluation_error)}</p>}
    </div>}
  </Drawer>;
}

export function Analytics({revision, notify, openRun}: Props & {openRun: OpenRun}) {
  const report = useData<{sample: number; average: number | null; metrics: Record<string, number | null>; evaluations: Evaluation[]}>("/analytics", revision, notify);
  if (!report) return <Pending/>;
  return <div className="stack">
    <Panel title="AI-generated performance scores" action={<div className="row-actions">
      <a className="secondary" href="/api/analytics/export/csv"><Download size={15}/> CSV</a>
      <a className="secondary" href="/api/analytics/export/json"><Download size={15}/> JSON</a>
    </div>}>
      {!report.sample ? <Empty><BarChart3 size={20}/> Completed conversations with support replies can be evaluated here.</Empty> :
        <><div className="summary"><div><p>Average overall score</p><strong>{report.average ?? "—"} / 5</strong></div><div><p>Evaluations in sample</p><strong>{report.sample}</strong></div></div>
        <div className="breakdown">{Object.entries(report.metrics).map(([name, value]) => <div key={name}>
          <span>{label(name)}</span><progress max={5} value={value ?? 0}/><strong>{value ?? "—"}</strong></div>)}</div></>}
    </Panel>
    {!!report.sample && <Panel title="Recent evaluations"><div className="table-scroll"><table>
      <thead><tr><th>Date</th><th>Overall score</th><th>AI summary</th><th/></tr></thead>
      <tbody>{report.evaluations.map(item => <tr key={item.conversation_id}><td>{time(item.created_at)}</td><td>{item.overall_score ?? "—"} / 5</td>
        <td><span className="truncate-text">{item.evaluation_summary}</span></td>
        <td><button className="secondary" onClick={() => openRun(item.conversation_id)}>Review <ArrowUpRight size={14}/></button></td></tr>)}</tbody>
    </table></div></Panel>}
  </div>;
}
