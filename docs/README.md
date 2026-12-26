# Serebro user guides

Serebro sets up coding agents (Claude Code, Codex and others) and the sandboxes they run in (sandbox-runtime, Docker and others). You decide which folder an agent works in, which websites it can reach and which keys it gets. Serebro writes the settings your sandbox and agent need. Then you start the agent from your terminal, or chat with it in the browser.

These guides are for people using Serebro. They do not cover how it is built: for that, see the [project README](../README.md).

The guides follow the [Diátaxis](https://diataxis.fr/) layout, so each page does one job. Pick by what you need right now:

| I want to… | Go to |
|---|---|
| **Learn** by doing, from nothing to a working agent | [Tutorial: Your first sandboxed agent](tutorials/first-sandboxed-agent.md) |
| **Get a task done** | [How-to guides](#how-to-guides) |
| **Look something up** | [Reference](#reference) |
| **Understand** how the pieces fit | [Explanation](#explanation) |

New here? Do the tutorial first. It takes about 20 minutes and every other page assumes you have done it.

## Tutorial

- [Your first sandboxed agent](tutorials/first-sandboxed-agent.md): install Serebro, create an environment, test it, chat with the agent, watch the sandbox block something, allow it, then start the same agent from your terminal.

## How-to guides

Set up an environment:

- [Choose a sandbox](how-to/choose-a-sandbox.md)
- [Run an agent in Docker](how-to/run-in-docker.md): images, ports and limits. Podman and Apple container work the same way.
- [Use nono when sandbox-runtime cannot run](how-to/use-nono.md): containers, missing tools.
- [Switch to another agent or sandbox](how-to/switch-agent-or-sandbox.md): keep the rules, and see what changes.
- [Import rules you already have](how-to/import-rules.md): from another sandbox's config file.

Set the rules:

- [Share one set of rules with a baseline](how-to/share-a-baseline.md): start every environment from the same file, and send it to others.
- [Give the agent network access](how-to/allow-network-access.md): package installs, extra websites, dev servers.
- [Control which files the agent can use](how-to/control-file-access.md): share more folders, hide folders, protect files.
- [Give the agent API keys](how-to/manage-credentials.md): add, replace and mask keys, or look them up in a vault.
- [Use your own policy file](how-to/use-a-policy-file.md): keep the rules in a file next to your code.

Work with agents:

- [Start an agent from your terminal](how-to/launch-from-a-terminal.md)
- [Change the rules during a chat](how-to/change-rules-during-a-chat.md)
- [Change an agent's own settings](how-to/manage-agent-settings.md): default model, approvals, MCP servers.
- [Add a sandbox, agent or credential manager with a plugin](how-to/write-a-plugin.md)
- [Fix common problems](how-to/troubleshoot.md): "will not start", failed checks, "Run failed".

## Reference

- [Environment settings](reference/environment-settings.md): every field on the environment form.
- [The baseline file](reference/baseline-file.md): every setting in the shared rules file.
- [The access panel and sandbox checks](reference/access-panel.md): what each label, tag and check means.
- [Supported agents](reference/agents.md): install commands, keys, domains and settings files for each agent.
- [Sandboxes compared](reference/sandboxes.md): what each sandbox can enforce, and how far each has been tested.
- [Server settings and data](reference/server-settings.md): environment variables and where Serebro keeps its files.

## Explanation

- [Core concepts](explanation/concepts.md): environment, workspace, agent, sandbox, launch and chat, and how they relate.
- [How Serebro keeps the agent contained](explanation/safety-model.md): what the sandbox does and does not protect.
