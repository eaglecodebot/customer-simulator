"use client";
import {useEffect, useState, type FormEvent} from "react";
import {MessagesSquare, Send} from "lucide-react";

type ChatMessage = {id: string; sender: "customer" | "support"; text: string; label?: string};
const intake = {
  purchase: {prompt: "Was your simulated purchase made online or through a sales representative?", expected: "Online", next: "support"},
  support: {prompt: "Tell us what help you need. You can request a support representative.", expected: "Connect me to a support representative", next: "category"},
  category: {prompt: "Which simulated product category do you need help with?", expected: "Premium", next: "issue"},
  issue: {prompt: "Briefly describe the issue for the mock support agent.", expected: "", next: "waiting"},
} as const;
type SandboxStage = keyof typeof intake | "waiting" | "agent";

function intakeMessage(chat: string, stage: SandboxStage, text: string): ChatMessage {
  return {id: `sandbox-intake:${chat}:${stage}`, sender: "support", text,
    label: stage === "agent" ? "Mock support agent" : "Sandbox support bot"};
}

export default function MockChat({chat}: {chat: string}) {
  const sandbox = chat.startsWith("sandbox-");
  const makeId = (prefix: string) => prefix + "-" + crypto.randomUUID();
  const [stage, setStage] = useState<SandboxStage>(sandbox ? "purchase" : "agent");
  const [messages, setMessages] = useState<ChatMessage[]>(() => sandbox
    ? [intakeMessage(chat, "purchase", intake.purchase.prompt)]
    : [{id: "hello-" + chat, sender: "support", text: "Hello! I’m the support representative for this QA chat. How can I help?"}]);
  const [customer, setCustomer] = useState("");
  const [support, setSupport] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (stage !== "waiting") return;
    const timer = window.setTimeout(() => {
      setMessages(items => [...items, intakeMessage(
        chat, "agent", "I’m the mock support agent. I have your test issue summary. How can I help?",
      )]);
      setStage("agent");
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [chat, stage]);

  function send(event: FormEvent, sender: ChatMessage["sender"], value: string) {
    event.preventDefault();
    const text = value.trim();
    if (!text || stage === "waiting" || (sender === "support" && stage !== "agent")) return;
    const message: ChatMessage = {id: makeId(sender), sender, text, label: sandbox && sender === "support" ? "Mock support agent" : undefined};
    const responses = [message];
    if (stage !== "agent") {
      const step = intake[stage];
      if (step.expected && text.toLowerCase() !== step.expected.toLowerCase()) {
        setError(`For this sandbox step, enter “${step.expected}”.`);
        return;
      }
      const next = step.next;
      const prompt = next === "waiting" ? "You’re in the sandbox queue. A mock agent will join shortly." : intake[next].prompt;
      responses.push(intakeMessage(chat, next, prompt));
      setStage(next);
    }
    setError("");
    setMessages(items => [...items, ...responses]);
    if (sender === "customer") setCustomer("");
    else setSupport("");
  }
  return <main className="mock-page">
    <section className="mock-chat" data-qa-chat="true" data-qa-authorized="true" data-qa-conversation-id={chat}>
      <header><MessagesSquare/><div><h1>{sandbox ? "Sandbox intake chat" : "Support QA chat"}</h1>
        <p>{chat} · {sandbox ? "Simulated messages and account actions" : "Automated test customers"}</p></div></header>
      <div className="mock-messages" data-qa-messages="true" role="log">
        {messages.map(message => <div key={message.id} data-qa-message-id={message.id} data-qa-sender={message.sender}>
          <small>{message.label ?? (message.sender === "support" ? "Support" : "Test customer")}</small>
          <p data-qa-text="true">{message.text}</p>
        </div>)}
      </div>
      {error && <p className="help" role="alert">{error}</p>}
      <form className="mock-form" onSubmit={event => send(event, "customer", customer)}>
        <input data-qa-input="true" type="text" aria-label="Customer message" placeholder="Customer message"
          value={customer} onChange={event => setCustomer(event.target.value)} maxLength={4500}/>
        <button data-qa-send="true" className="primary" type="submit" disabled={stage === "waiting" || !customer.trim()}><Send size={16}/> Send</button>
      </form>
      <form className="mock-form support-form" onSubmit={event => send(event, "support", support)}>
        <input type="text" aria-label="Support reply" placeholder="Type a reply as support"
          value={support} onChange={event => setSupport(event.target.value)} maxLength={4500} disabled={stage !== "agent"}/>
        <button className="secondary" type="submit" disabled={stage !== "agent" || !support.trim()}>Reply as support</button>
      </form>
    </section>
  </main>;
}
