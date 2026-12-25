# Change an agent's own settings

Every agent keeps its settings in a different file and format. The **Agents** page shows them in one place and lets you change the common ones: the default model, when the agent asks for approval, and MCP servers.

These are the agent's own settings on this machine. They apply whenever you use the agent, **with or without** a sandbox. To change something for one environment only, use the environment form instead.

## Change the model or approvals

1. Click **Agents** at the top, then **Settings** on the agent's card.
2. Under **Defaults**, change **Model** or **Approvals**. Leave the model empty for the agent's own default.
3. Click **Save** next to the field.

An environment's own model and approval setting are used instead of these when you start the agent from Serebro.

> **Never ask** is safe inside a sandbox. In the agent's own settings it also applies when you start the agent without one, and then nothing stops it.

## Add an MCP server

1. Open the agent's settings and find **MCP servers**.
2. Under **Add one**, type a name and pick the kind: **Command**, **HTTP address** or **SSE address**.
3. Type the command or address. Put quotes around any part that contains spaces.
4. If it needs variables or headers, type them one per line, such as `TOKEN=value`.
5. Click **Add server**.

A server also has to work inside the sandbox. A command must be available there, and a web address must be on the list of [allowed websites](allow-network-access.md).

## Copy MCP servers between agents

1. Open the settings of the agent that should **receive** the servers.
2. Under **Copy from another agent**, choose the agent to copy from.
3. Click **Copy**.

Serebro translates each one to the other agent's format. Keys are copied too. Servers with a name that already exists are left alone.

## Undo a change

Before each change, Serebro copies the old file to `backups/<agent>/` in its [data folder](../reference/server-settings.md#where-data-is-kept). It keeps the last 20. Copy the one you want back over the agent's file.

## If it does not save

| Message | What to do |
|---|---|
| **These settings changed on disk since the page was opened** | The agent or another program changed the file. Reload the page and make your change again. |
| **Serebro cannot read these settings** | The file has a mistake in it. Fix it in an editor, then reload. |
| **This file is laid out in a way Serebro cannot change safely** | Nothing was written. Edit the file by hand. |
