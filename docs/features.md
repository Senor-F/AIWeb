# Features

## Chat

- **While an agent works**: send a message to steer it, or press **Stop**.
- **Sessions** (sidebar, ☰ on a phone): open, rename (✎) or close (×) sessions. Closing keeps the chat. A renamed session keeps its name after a restart.
- **Past chats**: reopen any saved chat of the folder. `pi --resume` and `claude --resume` see the same chats.
- **Folder bar**: move the session to another folder. This starts a new chat.
- **Model and thinking**: change them in the row above the message box. A model chosen for pi also becomes pi's default.
- **Commands** (pi): `/new`, `/compact`, `/reload`, `/model`, `/thinking`, `/name`, `/export`, `/session`, `/clone`, `/help`. Start with `//` to send the text as it is.
- **Restart pi** (↻): reloads pi's extensions and keeps the chat.
- **Read aloud**: a button on each reply.

## Files

- **Add**: drag, paste or use the paperclip. Images go into the message; other files are saved in the session's `.aiweb-uploads/` folder. Limit: 25 MB.
- **View**: tap a file path in a reply, or open **Files** (F8 on wide screens). Images, PDF, audio, video, text and HTML open in the page.
- **Download** saves the file to your device. **Share** needs HTTPS or localhost.

## Notifications

Sessions drawer → **Notifications**: finished replies, messages from other sessions, and questions, shown only while you are not looking. Browsers allow them only on HTTPS or localhost; the desktop and Android apps have no such limit. Unread counts always show in the session list.

## Billing (pi)

Each pi session uses your Claude plan or API credits; switch at any time without losing the chat. The plan login lives in `~/.pi/agent-subscription`. Claude Code always uses its own login.

**Usage & stats** shows plan limits, spending, context use and totals. Costs are estimates from list prices.

## Sessions that work together

Type `@name your text` to send a message to another session. Agents have four tools for the same purpose:

| Tool | Does |
|---|---|
| `aiweb_sessions` | Lists sessions |
| `aiweb_send` | Messages a session and wakes it if it is stopped; can wait for the reply |
| `aiweb_inspect` | Reads a session's latest messages |
| `aiweb_spawn` | Starts a session with a first message |

Each session can send 20 messages per 10 minutes, so two agents cannot loop forever.

## Several machines

The Android and native apps can switch between machines: add each one with its address and token.

To combine usage and let sessions message each other across machines, create `~/.config/aiweb/peers.json` on each machine (Windows: `%APPDATA%\aiweb\peers.json`) and list the others:

```json
{
  "name": "Desktop",
  "peers": [
    { "name": "Laptop", "url": "http://100.x.y.z:8787", "token": "<its token>", "messages": true }
  ]
}
```

Make it private with `chmod 600`, because it holds tokens. Messages need `"messages": true` on both sides; then write to `@name@machine`.
