"use client";
import {useState, type FormEvent} from "react";
import {MessagesSquare, Send} from "lucide-react";

type ChatMessage = {id: string; sender: "customer" | "support"; text: string};

export default function MockChat({chat}: {chat: string}) {
  const makeId = (prefix: string) => prefix + "-" + crypto.randomUUID();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {id: "hello-" + chat, sender: "support", text: "Hello! I’m the support representative for this QA chat. How can I help?"},
  ]);
  const [customer, setCustomer] = useState("");
  const [support, setSupport] = useState("");
  function send(event: FormEvent, sender: ChatMessage["sender"], value: string) {
    event.preventDefault();
    if (!value.trim()) return;
    const message = {id: makeId(sender), sender, text: value.trim()};
    setMessages(items => [...items, message]);
    if (sender === "customer") setCustomer("");
    else setSupport("");
  }
  return <main className="mock-page">
    <section className="mock-chat" data-qa-chat="true" data-qa-authorized="true" data-qa-conversation-id={chat}>
      <header><MessagesSquare/><div><h1>Support QA chat</h1><p>{chat} · Automated test customers</p></div></header>
      <div className="mock-messages" data-qa-messages="true" role="log">
        {messages.map(message => <div key={message.id} data-qa-message-id={message.id} data-qa-sender={message.sender}>
          <small>{message.sender === "support" ? "Support" : "Test customer"}</small>
          <p data-qa-text="true">{message.text}</p>
        </div>)}
      </div>
      <form className="mock-form" onSubmit={event => send(event, "customer", customer)}>
        <input data-qa-input="true" type="text" aria-label="Customer message" placeholder="Customer message"
          value={customer} onChange={event => setCustomer(event.target.value)} maxLength={4500}/>
        <button data-qa-send="true" className="primary" type="submit" disabled={!customer.trim()}><Send size={16}/> Send</button>
      </form>
      <form className="mock-form support-form" onSubmit={event => send(event, "support", support)}>
        <input type="text" aria-label="Support reply" placeholder="Type a reply as support"
          value={support} onChange={event => setSupport(event.target.value)} maxLength={4500}/>
        <button className="secondary" type="submit" disabled={!support.trim()}>Reply as support</button>
      </form>
    </section>
  </main>;
}
