"use client";

import {useState, type FormEvent} from "react";
import {FlaskConical, Gauge, KeyRound} from "lucide-react";
import {api, label, time} from "@/lib/api";
import type {ModelConfig, ModelInput, Provider, ProviderInput, Usage} from "@/lib/types";
import {Create, Drawer, Empty, Field, Panel, Pending, Status, Toggle, useData, type Changed, type Notify} from "./common";

type Props = {revision: number; changed: Changed; notify: Notify};
const defaults: ProviderInput = {
  provider_name: "", provider_type: "gemini", base_url: "", model_id: "", quota_group: "", priority: 10,
  enabled: true, rpm_limit: 30, tpm_limit: 30000, rpd_limit: 500, daily_budget: 0,
  price_input_per_million: 0, price_output_per_million: 0, max_concurrency: 2, timeout: 12, retries: 1,
};
const numeric = [
  ["priority", "Priority", 1, 9999, 1], ["rpm_limit", "Requests per minute", 0, 100000, 1],
  ["tpm_limit", "Tokens per minute", 0, 100000000, 1], ["rpd_limit", "Requests per UTC day", 0, 1000000, 1],
  ["daily_budget", "Daily budget (USD)", 0, 100000, 0.001], ["max_concurrency", "Concurrent requests", 1, 16, 1],
  ["price_input_per_million", "Input price per 1M tokens (USD)", 0, 10000, 0.001],
  ["price_output_per_million", "Output price per 1M tokens (USD)", 0, 10000, 0.001],
  ["timeout", "Timeout in seconds", 2, 40, 0.5], ["retries", "Retries", 0, 2, 1],
] as const;

function providerInput(owner?: Provider): ProviderInput {
  if (!owner) return {...defaults};
  return Object.fromEntries(Object.keys(defaults).map(key => [key, owner[key as keyof ProviderInput]])) as ProviderInput;
}

function ProviderForm({provider, close, changed, notify}: {provider?: Provider; close: () => void} & Omit<Props, "revision">) {
  const [value, set] = useState(providerInput(provider));
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState("");
  const change = <K extends keyof ProviderInput>(field: K, next: ProviderInput[K]) => set(previous => ({...previous, [field]: next}));
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(provider ? "/providers/" + provider.provider_id : "/providers", provider ? "PUT" : "POST",
        {...value, api_key: key.trim() || undefined});
      changed(); notify("Provider saved."); close();
    } catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
  }
  return <Drawer title={provider ? "Edit API provider" : "Add API provider"} close={close}>
    <form className="form" onSubmit={save}>
      <div className="form-grid">
        <Field label="Provider name"><input value={value.provider_name} onChange={event => change("provider_name", event.target.value)}
          placeholder="Gemini QA project" maxLength={120} required/></Field>
        <Field label="Provider type"><select value={value.provider_type} onChange={event => change("provider_type", event.target.value as ProviderInput["provider_type"])}>
          <option value="gemini">Google Gemini</option><option value="groq">Groq</option><option value="compatible">OpenAI-compatible</option>
        </select></Field>
      </div>
      <Field label={provider ? "Replacement API key (optional)" : "API key"}><input type="password" value={key}
        onChange={event => setKey(event.target.value)} autoComplete="new-password" required={!provider} minLength={4} maxLength={2048}/></Field>
      {value.provider_type === "compatible" && <Field label="API base URL"><input type="url" value={value.base_url}
        onChange={event => change("base_url", event.target.value)} placeholder="https://api.example.com/v1" required/></Field>}
      <div className="form-grid">
        <Field label="Default model ID"><input value={value.model_id} onChange={event => change("model_id", event.target.value)}
          maxLength={150} placeholder="Model ID from the provider console" required/></Field>
        <Field label="Shared quota group"><input value={value.quota_group} onChange={event => change("quota_group", event.target.value)}
          placeholder="Project or organization name" maxLength={120} required/></Field>
      </div>
      <p className="help">Use the same quota group for keys that share provider limits. A zero quota or budget field disables that local cap.</p>
      <div className="form-grid">{numeric.map(([key, title, min, max, step]) => <Field key={key} label={title}>
        <input type="number" value={value[key]} min={min} max={max} step={step} required
          onChange={event => change(key, Number(event.target.value))}/></Field>)}</div>
      <Toggle label="Include this provider in automatic routing" value={value.enabled} set={enabled => change("enabled", enabled)}/>
      <div className="form-actions"><button className="primary" disabled={busy}>Save provider</button></div>
    </form>
  </Drawer>;
}

export function Providers({revision, changed, notify}: Props) {
  const providers = useData<Provider[]>("/providers", revision, notify);
  const [edit, setEdit] = useState<Provider | "new">();
  const [usage, setUsage] = useState<Provider>();
  const [testing, setTesting] = useState("");
  const attempts = useData<Usage[]>(usage ? "/providers/" + usage.provider_id + "/usage" : null, revision, notify);
  async function test(provider: Provider) {
    setTesting(provider.provider_id);
    try {await api("/providers/" + provider.provider_id + "/test", "POST"); notify("Provider connection succeeded.");}
    catch (error) {notify((error as Error).message, true);} finally {setTesting(""); changed();}
  }
  async function remove(provider: Provider) {
    if (!confirm("Delete " + provider.provider_name + " and its saved model settings?")) return;
    try {await api("/providers/" + provider.provider_id, "DELETE"); changed(); notify("Provider deleted.");}
    catch (error) {notify((error as Error).message, true);}
  }
  return <>
    <Panel title="Provider configurations" action={<Create onClick={() => setEdit("new")}>Add provider</Create>}>
      {!providers ? <Pending/> : !providers.length ? <Empty><KeyRound size={20}/> Add a provider to generate replies and evaluations.</Empty> :
      <div className="table-scroll"><table><thead><tr><th>Provider</th><th>Model</th><th>Priority</th><th>Health</th><th>Actions</th></tr></thead><tbody>
        {providers.map(provider => <tr key={provider.provider_id}>
          <td><strong>{provider.provider_name}</strong><small>{label(provider.provider_type)} · {provider.quota_group}</small></td><td><code>{provider.model_id}</code></td>
          <td>{provider.priority}</td><td><Status value={provider.enabled ? provider.health : "disabled"}/>
            {provider.last_error && <small>{label(provider.last_error)}</small>}</td>
          <td><div className="row-actions"><button disabled={testing === provider.provider_id} onClick={() => void test(provider)}>
            <FlaskConical size={14}/>{testing === provider.provider_id ? "Testing…" : "Test"}</button>
          <button onClick={() => setUsage(provider)}><Gauge size={14}/> Usage</button><button onClick={() => setEdit(provider)}>Edit</button>
          <button className="text-danger" onClick={() => void remove(provider)}>Delete</button></div></td>
        </tr>)}</tbody></table></div>}
    </Panel>
    {edit && <ProviderForm provider={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} changed={changed} notify={notify}/>}
    {usage && <Drawer title={usage.provider_name + " usage"} close={() => setUsage(undefined)}>
      <div className="form">{!attempts ? <Pending/> : !attempts.length ? <Empty>No recorded requests.</Empty> :
        <div className="table-scroll"><table><thead><tr><th>Time</th><th>Result</th><th>Tokens</th><th>Est. cost</th></tr></thead><tbody>
          {attempts.map(row => <tr key={row.attempt_id}><td>{time(row.timestamp)}<small>{label(row.purpose)}</small></td>
            <td><Status value={row.status}/><small>{row.error && label(row.error)}{row.fallback_events ? " · Fallback" : ""}</small></td>
            <td>{row.input_tokens + row.output_tokens}</td><td>${row.estimated_cost.toFixed(5)}</td></tr>)}
        </tbody></table></div>}</div>
    </Drawer>}
  </>;
}

const modelDefaults: ModelInput = {provider_id: "", model_id: "", temperature: 0.7, max_output_tokens: 900,
  timeout: null, retries: null, capabilities: ["text", "structured"], enabled: true};

function ModelForm({model, providers, close, changed, notify}: {model?: ModelConfig; providers: Provider[]; close: () => void} & Omit<Props, "revision">) {
  const [value, set] = useState<ModelInput>(() => model ? {
    provider_id: model.provider_id, model_id: model.model_id, temperature: model.temperature,
    max_output_tokens: model.max_output_tokens, timeout: model.timeout, retries: model.retries,
    capabilities: model.capabilities, enabled: model.enabled,
  } : modelDefaults);
  const [busy, setBusy] = useState(false);
  const change = <K extends keyof ModelInput>(field: K, next: ModelInput[K]) => set(previous => ({...previous, [field]: next}));
  return <Drawer title={model ? "Edit model settings" : "Configure a model"} close={close}>
    <form className="form" onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      try {await api("/models", "PUT", value); notify("Model settings saved."); changed(); close();}
      catch (error) {notify((error as Error).message, true);} finally {setBusy(false);}
    }}>
      <div className="form-grid">
      <Field label="Provider"><select value={value.provider_id} required disabled={!!model} onChange={event => {
        const selected = providers.find(item => item.provider_id === event.target.value);
        set(previous => ({...previous, provider_id: event.target.value, model_id: selected?.model_id || ""}));
      }}><option value="">Choose a provider</option>{providers.map(item => <option key={item.provider_id} value={item.provider_id}>{item.provider_name}</option>)}</select></Field>
      <Field label="Model ID"><input value={value.model_id} required disabled={!!model} onChange={event => change("model_id", event.target.value)}/></Field>
      <Field label="Temperature"><input type="number" min={0} max={2} step={0.1} value={value.temperature}
        onChange={event => change("temperature", Number(event.target.value))} required/></Field>
      <Field label="Maximum output tokens"><input type="number" min={128} max={4096} value={value.max_output_tokens}
        onChange={event => change("max_output_tokens", Number(event.target.value))} required/></Field>
      <Field label="Timeout override (seconds)"><input type="number" min={2} max={40} step={0.5} value={value.timeout ?? ""}
        placeholder="Provider default" onChange={event => change("timeout", event.target.value ? Number(event.target.value) : null)}/></Field>
      <Field label="Retry override"><input type="number" min={0} max={2} value={value.retries ?? ""} placeholder="Provider default"
        onChange={event => change("retries", event.target.value ? Number(event.target.value) : null)}/></Field>
      </div>
      <div className="toggle-row">{["text", "structured", "vision"].map(capability => <Toggle key={capability}
        label={label(capability)} value={value.capabilities.includes(capability)} set={enabled => change("capabilities",
          enabled ? [...value.capabilities, capability] : value.capabilities.filter(item => item !== capability))}/>)}</div>
      <Toggle label="Model enabled" value={value.enabled} set={enabled => change("enabled", enabled)}/>
      <p className="help">Set the provider’s default model ID in API Manager to route requests through this configuration.</p>
      <div className="form-actions"><button className="primary" disabled={busy}>Save model</button></div>
    </form>
  </Drawer>;
}

export function Models({revision, changed, notify}: Props) {
  const providers = useData<Provider[]>("/providers", revision, notify);
  const models = useData<ModelConfig[]>("/models", revision, notify);
  const [edit, setEdit] = useState<ModelConfig | "new">();
  async function remove(config: ModelConfig) {
    if (!confirm("Delete the saved overrides for " + config.model_id + "?")) return;
    try {await api("/models/" + config.config_id, "DELETE"); changed(); notify("Overrides deleted.");}
    catch (error) {notify((error as Error).message, true);}
  }
  return <Panel title="Model configurations" action={providers?.length ? <Create onClick={() => setEdit("new")}>Configure model</Create> : undefined}>
    {!models || !providers ? <Pending/> : !models.length ? <Empty>{providers.length ? "Models use provider defaults until you save overrides." : "Add an API provider first."}</Empty> :
    <div className="table-scroll"><table><thead><tr><th>Model</th><th>Provider</th><th>Temperature</th><th>Output tokens</th><th>State</th><th>Actions</th></tr></thead>
      <tbody>{models.map(model => <tr key={model.config_id}><td><strong>{model.model_id}</strong><small>{model.capabilities.map(label).join(" · ")}</small></td>
        <td>{providers.find(provider => provider.provider_id === model.provider_id)?.provider_name || "—"}</td>
        <td>{model.temperature}</td><td>{model.max_output_tokens}</td><td><Status value={model.enabled ? "enabled" : "disabled"}/></td>
        <td><div className="row-actions"><button onClick={() => setEdit(model)}>Edit</button><button className="text-danger" onClick={() => void remove(model)}>Delete</button></div></td>
      </tr>)}</tbody></table></div>}
    {edit && providers && <ModelForm model={edit === "new" ? undefined : edit} providers={providers}
      close={() => setEdit(undefined)} changed={changed} notify={notify}/>}
  </Panel>;
}
