# Customer Simulator attended draft and automatic sandbox update

## Apply and deploy

Extract the archive. Copy its `backend` and `dashboard` folders into the root of your existing Customer Simulator Git repository. Confirm the replacement prompts for the files in the archive. Commit and push the changes together.

```powershell
git add backend dashboard
git commit -m "Add attended drafts and sandbox intake"
git push
```

Wait for both Railway services to deploy. Open the dashboard and refresh the page. The sandbox uses the installed fixed-ID extension.

## Attended replies in a live chat

Open **Customer Simulator** and choose **Draft reply** on a saved scenario. Choose whether the chat is still in intake or you have confirmed that a human agent joined. Paste the latest support message, add any confirmed facts needed for the reply, then select **Generate draft**. Read and edit the result before using **Copy reply**. Paste it into the live chat and send it yourself. The draft screen works separately from Browser Sessions. Pasted text goes to the AI provider you configured.

## Automatic intake in the built-in sandbox

1. Set `QA_MOCK_ENABLED=true` on the Railway dashboard service. Include the dashboard's public origin in the backend's `ALLOWED_QA_ORIGINS`.
2. Pair a browser profile with the dashboard's public origin as **Authorized chat origin**. Use your backend's public address in **Backend address**.
3. In the paired profile, open `/qa/sandbox-window-1` on your dashboard. Leave that chat selected and use a separate window for the dashboard controls.
4. In **Customer Simulator**, select a scenario and the `sandbox-window-1` chat, then click **Start selected chats**.
5. Watch the automated customer select Online, request a mock representative, choose Premium, and give the mock a summary of the saved scenario. It waits for the sandbox's explicit mock-agent marker before invoking the configured AI provider. You can enter a simulated agent reply using **Reply as support** after the handoff.
6. Use a fresh sandbox page or reload the fixture after ending the run to start the intake sequence from the first question.

Automatic intake and its simulated refund replies are available on the built-in sandbox on the dashboard origin. Scenarios with **Require approval for every message** still pause for approval. The live-chat draft workflow uses a human decision at the point of sending.

## Verification

The Next.js production build passed. Eight backend and dashboard tests passed, including the attended draft endpoint, sandbox wait state, verified agent marker and rejection of the sandbox automation behavior on another origin. Ten extension tests and a simulated DOM check of the sandbox UI passed. The native Chrome test was skipped in this run. Deploying this patch and testing the user's live Railway configuration remain pending.
