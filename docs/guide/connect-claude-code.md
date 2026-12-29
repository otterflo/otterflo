# Connect Claude Code

Claude Code can work in your Otterflo workspace from your own terminal: the files, tasks and databases you can open, under your agent rules. It signs in with your Otterflo account in the browser, so no key goes in Claude Code.

## Add Otterflo to Claude Code

1. In Otterflo, open Settings › API keys and agents. Under **Connect an agent**, **This workspace's MCP address** shows the workspace's own address, with **Copy**:

   ```
   https://api.otterflo.com/mcp/w/<workspace id>
   ```

2. Pick **Claude Code** and copy its command. Run it in a terminal:

   ```sh
   claude mcp add --transport http otterflo https://api.otterflo.com/mcp/w/<workspace id>
   ```

3. Start Claude Code, run `/mcp`, pick `otterflo` and sign in. Your browser opens Otterflo's consent page. If you're signed out there, you sign in on the same page first.

Each workspace has its own address, so a sign-in for one workspace never works in another.

## The consent page

The page reads **Claude Code wants to work in Otterflo as you**, then shows:

| Part | What it shows |
|---|---|
| Where it comes from | What the agent says it is, such as "It calls itself Claude Code · signing in on this computer", and **Only continue if you just started this.** |
| You | Your name and email. **Not you? Use another account** switches accounts |
| Workspace | The workspace the address names. With the shared address, `https://api.otterflo.com/mcp`, you pick one of your workspaces here |
| Which computer is this? | A name such as "Work laptop", asked the first time. Settings lists the agent by it: "Claude Code on Work laptop" |
| What it can do | Read and change what you can open in Acme, as your agent rules allow. Use your plugins, asking you first where your rules say. Ask you in your agent or your Inbox before anything your rules say to ask |

Choose **Allow**. The page says **Claude Code is connected to Acme** and hands the sign-in back to Claude Code. Close the tab and go back to Claude Code. **Cancel** connects nothing.

## What Claude Code can do then

- **It works as you.** It reaches the folders, tasks, routines, designs and databases you can open, and nothing else. Database columns stay masked as they are for you.
- **Your rules hold.** Each tool follows your agent rules (Settings › Agent rules): **Always allow** runs, **Ask first** asks, **Blocked** isn't offered. A new connection works in **Auto**: changes you can undo run, and deleting, sending, spending and sharing access ask ([What agents do on their own](agent-rules.md)).
- **It asks you** in Claude Code, or as a card in your Inbox.
- **Its edits are labeled** "Claude Code on Work laptop" in [History](history.md) and in each file's own history, with **Undo just this** for each.
- **No key in the agent.** Claude Code keeps its own sign-in and renews it. A connection unused for 90 days ends: run `/mcp` and sign in again.

## Connected agents

Settings › API keys and agents › **Connected agents** lists each agent signed in, by computer, with its **Mode** and when it was last used.

- **Mode:** Ask before changes, Accept edits, Auto or Full access, up to the highest mode your workspace allows.
- The row's menu has **Rename computer** and **Revoke**. A revoked agent stops at once, and works again only after it signs in again.
- Owners and admins see everyone's agents and can revoke any of them.
- Signing out your other devices, or changing your password, ends every connection too.

## Other agents

The same box has a line for each agent, with **Copy**. Each one signs in the same way.

| Agent | Add Otterflo | Then |
|---|---|---|
| Codex | `codex mcp add otterflo --url <address>` | `codex mcp login otterflo` opens the sign-in in your browser |
| VS Code with Copilot | `code --add-mcp '{"name":"otterflo","type":"http","url":"<address>"}'` | VS Code asks you to trust the server, then to sign in |
| Cursor | `{"mcpServers":{"otterflo":{"url":"<address>"}}}` in `~/.cursor/mcp.json` | Turn otterflo on in Cursor's MCP settings and sign in |
| Gemini CLI | `gemini mcp add --transport http otterflo-acme <address>` | Run `/mcp auth otterflo-acme` in Gemini CLI |

Settings also has OpenCode, Antigravity, Kiro and Grok Build. On a computer with the [Otterflo app](desktop-app.md), the **Agents** card in Settings › This computer sets agents up for you, with nothing to sign in to.

## With an API key instead

For an agent that can't sign in through a browser, such as one on a server, make a key: Settings › API keys and agents › **Create key**. It is shown once. Send it as a header:

```sh
claude mcp add --transport http otterflo https://api.otterflo.com/mcp/w/<workspace id> --header "Authorization: Bearer ofk_…"
```

A key's calls act as you and follow your rules in Auto. A key can't give agents more than they have: it can make a rule stricter, but to loosen one, share an account with more people or add a secret, sign in to Otterflo. Keep the key out of shared files, and revoke it under **Keys** when you no longer need it.
