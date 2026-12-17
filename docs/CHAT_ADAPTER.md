# Connect your support chat

This release includes a first-party Chrome adapter and a working test chat. You can try the included chat without editing any HTML. The workspace's existing chat can be connected by applying the same data attributes to its rendered chat components in its source repository. The attributes do not alter the layout or appearance of the chat.

| Apply to | Required markup | Meaning |
| --- | --- | --- |
| QA chat container | `data-qa-chat data-qa-authorized="true" data-qa-conversation-id="qa-123"` | The single visible QA chat with its actual stable test conversation ID |
| Message list | `data-qa-messages` | Messages mounted in DOM order |
| Message row | `data-qa-message-id="message-123" data-qa-sender="support"` | One stable, never-reused ID and the author, either `support` or `customer` |
| Text within a message row | `data-qa-text` | Final visible message text excluding timestamps, names, attachments and controls |
| Customer composer | `data-qa-input` on a `textarea` or `input[type=text]` | Exactly one editable field inside the authorized chat |
| Customer send button | `data-qa-send` on a `button` | Exactly one button inside the same chat that sends the composer text |

Conversation and message identifiers accept letters, digits, periods, colons, underscores and hyphens, up to 160 characters. Use black-box test accounts and an operator-visible QA label. Apply the authorization marker only to authorized test conversations and remove it as soon as the conversation closes or changes to a real account. The customer message row should appear after the site's normal send path and represent confirmed outgoing delivery. Delay rendering a QA hook on a message until its text is complete. This contract rejects changed or reused IDs and empty or overlong text.

The actual working example is in `dashboard/src/app/qa/[chat]/mock-chat.tsx`. Markup example for a first-party integration:

```html
<section data-qa-chat data-qa-authorized="true" data-qa-conversation-id="qa-123">
  <p>Support QA chat · Automated test customer</p>
  <div data-qa-messages>
    <div data-qa-message-id="support-001" data-qa-sender="support">
      <span data-qa-text>How can I help?</span>
    </div>
  </div>
  <form>
    <textarea data-qa-input aria-label="Customer message"></textarea>
    <button data-qa-send type="submit">Send</button>
  </form>
</section>
```

Keep the selected chat tab active within each window. Four windows can remain open and unfocused as long as their chat tabs remain selected. The adapter reads the DOM, so a small window or a long scrollback does not require scrolling. When a virtualized list unmounts messages, MongoDB retains already captured messages. The adapter ignores older messages loaded before its latest known message and pauses if the visible list jumps without an overlapping message.

For site integration validation, use a test conversation where the UI receives at least one support message, generates a short reply, displays the confirmed customer message, and changes chat identities. Exercise reconnect, reload, tab change, draft text in the composer, disabled send and stop. Check the transcript and the actual chat for duplicates. Cross-origin frames, closed shadow roots, custom editors and third-party widgets require different adapters.
