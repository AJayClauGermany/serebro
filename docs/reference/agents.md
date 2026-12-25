# Supported agents

Serebro sets up these coding agents. With sandbox-runtime and nono, the agent must be installed on the machine that runs Serebro, and found on the `PATH` of the terminal that started it. The other sandboxes have their own copy.

## What each agent needs

| Agent | Install | Program looked for | Key it usually needs | Model API domains | Settings folders it writes |
|---|---|---|---|---|---|
| **Claude Code** | `npm install -g @anthropic-ai/claude-code` | `claude` | `ANTHROPIC_API_KEY` | `api.anthropic.com` | `~/.claude`, `~/.claude.json` |
| **Codex** | `npm install -g @openai/codex` | `codex` | `CODEX_API_KEY` | `api.openai.com` | `~/.codex` |
| **Gemini CLI** | `npm install -g @google/gemini-cli` | `gemini` | `GEMINI_API_KEY` | `generativelanguage.googleapis.com` | `~/.gemini` |
| **Qwen Code** | `npm install -g @qwen-code/qwen-code` | `qwen` | `OPENAI_API_KEY` | `dashscope.aliyuncs.com`, `dashscope-intl.aliyuncs.com` | `~/.qwen` |
| **OpenCode** | `npm install -g opencode-ai` | `opencode` | `ANTHROPIC_API_KEY` | `api.anthropic.com`, `models.dev` | `~/.local/share/opencode`, `~/.config/opencode`, `~/.cache/opencode`, `~/.local/state/opencode` |
| **GitHub Copilot CLI** | `npm install -g @github/copilot` | `copilot` | `COPILOT_GITHUB_TOKEN` | `api.github.com`, `github.com`, `*.githubcopilot.com` | `~/.copilot` |
| **Grok Build** | `curl -fsSL https://x.ai/cli/unified/install.sh \| bash` | `grok` | `XAI_API_KEY` | `api.x.ai` | `~/.grok` |
| **Pi** | `npm install -g @earendil-works/pi-coding-agent pi-acp` | `pi` | `ANTHROPIC_API_KEY` | `api.anthropic.com` | `~/.pi` |
| **Crush** | `npm install -g @charmland/crush` | `crush` | `ANTHROPIC_API_KEY` | `api.anthropic.com`, `catwalk.charm.land` | `~/.config/crush`, `~/.local/share/crush` |
| **Droid** | `npm install -g droid` | `droid` | `FACTORY_API_KEY` | `*.factory.ai` | `~/.factory` |
| **goose** | `brew install block-goose-cli` | `goose` | `ANTHROPIC_API_KEY` | `api.anthropic.com` | `~/.config/goose`, `~/.local/share/goose`, `~/.local/state/goose` |
| **Amp** | `npm install -g @ampcode/cli` | `amp` | `AMP_API_KEY` | `ampcode.com`, `*.ampcode.com` | `~/.config/amp`, `~/.local/share/amp`, `~/.cache/amp` |
| **Aider** | `python -m pip install aider-install && aider-install` | `aider` | `ANTHROPIC_API_KEY` | `api.anthropic.com` | `~/.aider` |

The key, domains and folders in this table are what Serebro adds or suggests when you pick the agent. They appear in the access panel tagged **agent**.

Pi needs `pi` for the terminal and `pi-acp` for browser chats.

## What each agent supports

"Approval choices" are the options of **From a terminal, the agent should** that the agent has. "Image recipe" means Serebro can build a container image with the agent in it.

| Agent | Browser chats | Approval choices | Image recipe |
|---|---|---|---|
| **Claude Code** | Yes | Ask, edits, never | Yes |
| **Codex** | Yes | Ask, never | Yes |
| **Gemini CLI** | No | Ask, edits, never | Yes |
| **Qwen Code** | No | Ask, edits, never | Yes |
| **OpenCode** | Yes, not on Linux | Ask, never | Yes |
| **GitHub Copilot CLI** | No | Ask, edits, never | Yes |
| **Grok Build** | Yes | Ask, never | No |
| **Pi** | Yes | Never | Yes |
| **Crush** | No | Ask, never | Yes |
| **Droid** | No | Ask, edits, never | Yes |
| **goose** | No | Ask, edits, never | No |
| **Amp** | No | Ask | Yes |
| **Aider** | No | Ask, never | Yes |

If you pick a choice the agent does not have, Serebro uses the nearest stricter one. If there is none, as with Pi, it uses the one the agent has. The panel tells you.

Only Claude Code has been run from start to finish in Serebro. For the others, the commands and settings files come from each agent's documentation or its own program.

## Settings files

These are the files the **Agents** page reads and changes. See [Change an agent's own settings](../how-to/manage-agent-settings.md).

| Agent | File | Model | Approvals | MCP servers |
|---|---|---|---|---|
| **Claude Code** | `~/.claude/settings.json`, `~/.claude.json` | Yes | Yes | Yes |
| **Codex** | `~/.codex/config.toml` | Yes | Yes | Yes |
| **Gemini CLI** | `~/.gemini/settings.json` | Yes | Yes, except never | Yes |
| **Qwen Code** | `~/.qwen/settings.json` | Yes | Yes | Yes |
| **OpenCode** | `~/.config/opencode/opencode.json` or `.jsonc` | Yes | – | Yes |
| **GitHub Copilot CLI** | `~/.copilot/settings.json`, `~/.copilot/mcp-config.json` | Yes | Ask, never | Yes |
| **Grok Build** | `~/.grok/config.toml` | Yes | – | Yes |
| **Pi** | `~/.pi/agent/settings.json`, `~/.pi/agent/mcp.json` | Yes | – | Yes |
| **Crush** | `~/.config/crush/crush.json` | – | Yes | Yes |
| **Droid** | `~/.factory/settings.json`, `~/.factory/mcp.json` | Yes | Yes | Yes |
| **goose** | `~/.config/goose/config.yaml` | – | Yes | Yes, no SSE |
| **Amp** | `~/.config/amp/settings.json` or `.jsonc` | – | – | Yes |
| **Aider** | `~/.aider.conf.yml` | Yes | – | – |

## Model names

The **Model** box accepts any text and suggests a few names for some agents. `default` means Serebro passes no model, so the agent uses its own setting.

Crush, Droid and Amp ignore the box, because they have no option for it when they start. Set the model inside the agent.

## Things to know about each agent

**In browser chats** every agent runs without asking permission. Approval prompts and built-in sandboxes are turned off, because Serebro's sandbox is the boundary. See [How Serebro keeps the agent contained](../explanation/safety-model.md).

**Claude Code** reads the project's own Claude settings (`.claude/` in the workspace) in browser chats. Serebro does not pass its own `ANTHROPIC_API_KEY` on to the agent: add the key under Credentials.

**OpenCode, Pi, Crush, goose and Aider** can use models from several providers. If you choose a provider other than Anthropic, add that provider's key under Credentials and its API domain under **Allowed domains**.

**Qwen Code** talks to any OpenAI-compatible API. Set `OPENAI_BASE_URL` in its own settings and allow that domain.

**OpenCode** browser chats do not work on Linux yet. Starting it from a terminal does not have this limit. Local ports are always allowed for it with sandbox-runtime and nono.

**Pi** never asks before it acts. In browser chats it chooses its model from its own settings file, and the **Model** field has no effect.

**Aider** also writes `.aider*` files in the project folder.
