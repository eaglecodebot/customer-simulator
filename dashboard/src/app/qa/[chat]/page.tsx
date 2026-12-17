import {notFound} from "next/navigation";
import MockChat from "./mock-chat";

export const dynamic = "force-dynamic";
export default async function MockChatPage({params}: {params: Promise<{chat: string}>}) {
  const {chat} = await params;
  if (process.env.QA_MOCK_ENABLED !== "true" || !/^[a-z0-9-]{1,40}$/i.test(chat)) notFound();
  return <MockChat chat={chat}/>;
}
