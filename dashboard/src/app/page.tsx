"use client";

import {useCallback, useEffect, useState, type FormEvent} from "react";
import {Activity, BarChart3, CircleStop, ClipboardList, Cpu, KeyRound, LayoutDashboard, LogOut, Menu, MessagesSquare, Monitor, Settings2, X} from "lucide-react";
import {api, ApiError} from "@/lib/api";
import type {Overview as OverviewData, User} from "@/lib/types";
import {Field, Pending, useData} from "@/components/common";
import {Models, Providers} from "@/components/providers";
import {Sessions, Simulator} from "@/components/simulator";
import {Analytics, Logs, Overview, RunDrawer} from "@/components/reports";
import {Settings} from "@/components/settings";

const sections = [
  {id: "overview", title: "Overview", subtitle: "Simulation activity and AI usage across your workspace.", icon: LayoutDashboard},
  {id: "providers", title: "API Manager", subtitle: "Manage encrypted credentials, provider priority and quotas.", icon: KeyRound},
  {id: "models", title: "AI Model Manager", subtitle: "Configure model settings and capabilities by provider.", icon: Cpu},
  {id: "sessions", title: "Browser Sessions", subtitle: "Control the chats detected in paired Chrome windows.", icon: Monitor},
  {id: "simulator", title: "Customer Simulator", subtitle: "Describe a customer’s problem and assign it to your QA chats.", icon: ClipboardList},
  {id: "logs", title: "Conversation Logs", subtitle: "Review transcripts, approvals and recorded outcomes.", icon: MessagesSquare},
  {id: "analytics", title: "Performance Analytics", subtitle: "Compare AI evaluations using recorded support conversations.", icon: BarChart3},
  {id: "settings", title: "System Settings", subtitle: "Pair Chrome devices and manage simulation controls.", icon: Settings2},
] as const;
type Section = typeof sections[number]["id"];

function SignIn({success, initialError}: {success: (value: User) => void; initialError: string}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState(initialError);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setFailure("");
    try {
      await api("/auth/login", "POST", {email, password});
      success(await api<User>("/auth/me"));
    } catch (error) {setFailure((error as Error).message);} finally {setBusy(false);}
  }
  return <main className="login-page"><section className="login">
    <div className="brand-icon"><MessagesSquare size={25}/></div><h1>Customer Simulator</h1><p>Sign in to your support QA workspace.</p>
    <form className="form" onSubmit={submit}>
      <Field label="Email"><input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required/></Field>
      <Field label="Password"><input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required/></Field>
      {failure && <p className="text-danger" role="alert">{failure}</p>}
      <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </section></main>;
}

function Workspace({user, signOut}: {user: User; signOut: () => void}) {
  const [tab, setTab] = useState<Section>("overview");
  const [revision, setRevision] = useState(0);
  const [openRun, setRun] = useState<string>();
  const [notice, setNotice] = useState<{message: string; failure: boolean}>();
  const [connected, setConnected] = useState(false);
  const [menu, setMenu] = useState(false);
  const [stopping, setStopping] = useState(false);
  const changed = useCallback(() => setRevision(previous => previous + 1), []);
  const notify = useCallback((message: string, failure = false) => setNotice({message, failure}), []);
  const data = useData<OverviewData>("/overview", revision, notify);
  useEffect(() => {
    const source = new EventSource("/api/events");
    source.onopen = () => setConnected(true);
    source.addEventListener("update", changed);
    source.onerror = () => setConnected(false);
    const timer = setInterval(() => void api<User>("/auth/me").catch(error => {
      if (error instanceof ApiError && error.status === 401) signOut();
    }), 60000);
    return () => {source.close(); clearInterval(timer);};
  }, [changed, signOut]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const section = sections.find(item => item.id === tab)!;
  const props = {revision, changed, notify};
  return <div className="workspace">
    {menu && <button className="mobile-shade" aria-label="Close navigation" onClick={() => setMenu(false)}/>}
    <aside className={"sidebar" + (menu ? " sidebar-open" : "")}>
      <div className="brand"><div className="brand-icon"><MessagesSquare size={23}/></div><div><strong>Customer Simulator</strong><small>Support QA</small></div></div>
      <nav aria-label="Workspace">
        {sections.map(({id, title, icon: Icon}) => <button key={id} className={id === tab ? "current" : ""}
          aria-current={id === tab ? "page" : undefined} onClick={() => {setTab(id); setMenu(false);}}><Icon size={18}/>{title}</button>)}
      </nav>
      <div className="sidebar-footer"><span className="avatar">{user.email.slice(0, 2).toUpperCase()}</span>
        <div><strong>Administrator</strong><small title={user.email}>{user.email}</small></div>
        <button className="icon" aria-label="Sign out" onClick={async () => {
          try {await api("/auth/logout", "POST"); signOut();} catch (error) {notify((error as Error).message, true);}
        }}><LogOut size={17}/></button></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><div className="topbar-start"><button className="icon mobile-menu" onClick={() => setMenu(true)} aria-label="Open navigation"><Menu size={22}/></button>
        <span className="topbar-label"><Activity size={17}/> Support operations</span></div>
        <div className="topbar-actions"><span className={"live " + (connected ? "live-on" : "")}><i/>{connected ? "Live" : "Reconnecting"}</span>
          <button className="emergency" disabled={stopping || data?.controls.emergency} onClick={async () => {
            setStopping(true);
            try {await api("/settings/emergency/stop", "POST"); changed(); notify("Emergency stop engaged.");}
            catch (error) {notify((error as Error).message, true);} finally {setStopping(false);}
          }}><CircleStop size={16}/>{data?.controls.emergency ? "Automation stopped" : "Emergency stop"}</button>
        </div></header>
      <main className="dashboard"><div className="heading"><div><h1>{section.title}</h1><p>{section.subtitle}</p></div></div>
        {tab === "overview" && <Overview data={data} openRun={setRun}/>}
        {tab === "providers" && <Providers {...props}/>}
        {tab === "models" && <Models {...props}/>}
        {tab === "sessions" && <Sessions {...props} openRun={setRun} launch={() => setTab("simulator")}/>}
        {tab === "simulator" && <Simulator {...props}/>}
        {tab === "logs" && <Logs {...props} openRun={setRun}/>}
        {tab === "analytics" && <Analytics {...props} openRun={setRun}/>}
        {tab === "settings" && <Settings {...props}/>}
      </main>
    </div>
    {openRun && <RunDrawer key={openRun} id={openRun} {...props} close={() => setRun(undefined)}/>}
    {notice && <div className={"toast " + (notice.failure ? "toast-error" : "")} role={notice.failure ? "alert" : "status"}>
      <span>{notice.message}</span><button className="icon" onClick={() => setNotice(undefined)} aria-label="Dismiss"><X size={17}/></button></div>}
  </div>;
}

export default function Home() {
  const [user, setUser] = useState<User | null>();
  const [failure, setFailure] = useState("");
  const signOut = useCallback(() => setUser(null), []);
  useEffect(() => {
    api<User>("/auth/me").then(setUser).catch(error => {
      if (!(error instanceof ApiError) || error.status !== 401) setFailure(error.message);
      setUser(null);
    });
  }, []);
  return user === undefined ? <main className="login-page"><Pending/></main>
    : user ? <Workspace user={user} signOut={signOut}/> : <SignIn success={setUser} initialError={failure}/>;
}
