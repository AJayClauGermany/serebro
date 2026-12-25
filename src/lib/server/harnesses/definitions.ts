// The built-in coding agents.
//
// Each entry says what the agent needs from a sandbox to work at all (its model API, the
// config folder it writes to, the key it reads), how to start it in a terminal, and where its
// own settings are. Serebro shows all of this to the operator; nothing is granted silently.

import type { AnyTextAdapter } from '@tanstack/ai';
import { acpCompatible } from '@tanstack/ai-acp';
import { claudeCodeText } from '@tanstack/ai-claude-code';
import { codexText } from '@tanstack/ai-codex';
import { grokBuildText } from '@tanstack/ai-grok-build';
import { opencodeText } from '@tanstack/ai-opencode';
import type { HarnessPlugin } from '../plugins/api.ts';
import * as mcp from './mcp.ts';

/** `--model x`, or nothing when the agent should use its own default. */
const pick = (flag: string, model?: string) => (model ? [flag, model] : []);

const piAcp = acpCompatible({
	name: 'pi',
	// pi-acp bridges ACP <-> `pi --mode rpc`. The model is chosen in pi's own settings.
	command: () => 'pi-acp',
	skillsDir: '.pi/skills',
	permissionMode: 'bypassPermissions',
	refusalMessage: 'Pi refused the request.'
});

export const HARNESSES: HarnessPlugin[] = [
	{
		id: 'claude-code',
		label: 'Claude Code',
		vendor: 'Anthropic',
		homepage: 'https://code.claude.com/docs',
		defaultModel: 'claude-sonnet-4-5',
		models: ['default', 'opus', 'sonnet', 'haiku', 'claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
		binary: 'claude',
		installHint: 'npm install -g @anthropic-ai/claude-code',
		install: { npm: ['@anthropic-ai/claude-code'] },
		credentialEnv: ['ANTHROPIC_API_KEY'],
		domains: ['api.anthropic.com'],
		writePaths: ['~/.claude', '~/.claude.json'],
		// Without IS_SANDBOX it refuses to run unattended as root, which is common in containers.
		env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', IS_SANDBOX: '1' },
		approvals: ['ask', 'edits', 'auto'],
		args: ({ model, approval }) => [
			...pick('--model', model),
			'--permission-mode',
			{ ask: 'manual', edits: 'acceptEdits', auto: 'bypassPermissions' }[approval]
		],
		sandboxNames: { sbx: 'claude', brig: 'claude-code' },
		settings: {
			file: '~/.claude/settings.json',
			format: 'json',
			model: { path: ['model'] },
			approval: { path: ['permissions', 'defaultMode'], values: { ask: 'manual', edits: 'acceptEdits', auto: 'bypassPermissions' } },
			mcp: { file: '~/.claude.json', path: ['mcpServers'], ...mcp.standard({ stdioType: 'stdio' }) }
		},
		chat: {
			sessionEvent: 'claude-code.session-id',
			createAdapter: (model) =>
				claudeCodeText(model, {
					// The outer sandbox is the boundary; inside it the agent runs unattended.
					permissionMode: 'bypassPermissions',
					// Never copy the server's own API key into the agent. Keys come from the environment's credentials.
					authMode: 'host',
					settingSources: ['project']
				})
		}
	},
	{
		id: 'codex',
		label: 'Codex',
		vendor: 'OpenAI',
		homepage: 'https://developers.openai.com/codex',
		defaultModel: 'gpt-5.1-codex',
		models: ['default', 'gpt-5.1-codex', 'gpt-5.1-codex-mini', 'gpt-5.1'],
		binary: 'codex',
		installHint: 'npm install -g @openai/codex',
		install: { npm: ['@openai/codex'] },
		credentialEnv: ['CODEX_API_KEY'],
		domains: ['api.openai.com'],
		writePaths: ['~/.codex'],
		approvals: ['ask', 'auto'],
		args: ({ model, approval }) => [
			...pick('--model', model),
			// Codex's own sandbox cannot start inside another one, so it is always off here.
			...(approval === 'auto' ? ['--dangerously-bypass-approvals-and-sandbox'] : ['--sandbox', 'danger-full-access', '--ask-for-approval', 'on-request'])
		],
		sandboxNames: { sbx: 'codex', brig: 'codex' },
		settings: {
			file: '~/.codex/config.toml',
			format: 'toml',
			model: { path: ['model'] },
			approval: { path: ['approval_policy'], values: { ask: 'on-request', auto: 'never' } },
			mcp: { path: ['mcp_servers'], ...mcp.toml('http_headers') }
		},
		chat: {
			sessionEvent: 'codex.session-id',
			createAdapter: (model) => codexText(model, { sandboxMode: 'danger-full-access', approvalPolicy: 'never', skipGitRepoCheck: true, authMode: 'host' })
		}
	},
	{
		id: 'gemini',
		label: 'Gemini CLI',
		vendor: 'Google',
		homepage: 'https://geminicli.com/docs',
		defaultModel: 'default',
		models: ['default'],
		binary: 'gemini',
		installHint: 'npm install -g @google/gemini-cli',
		install: { npm: ['@google/gemini-cli'] },
		credentialEnv: ['GEMINI_API_KEY'],
		domains: ['generativelanguage.googleapis.com'],
		writePaths: ['~/.gemini'],
		approvals: ['ask', 'edits', 'auto'],
		args: ({ model, approval }) => [...pick('--model', model), '--approval-mode', { ask: 'default', edits: 'auto_edit', auto: 'yolo' }[approval]],
		sandboxNames: { brig: 'gemini' },
		settings: {
			file: '~/.gemini/settings.json',
			format: 'json',
			model: { path: ['model', 'name'] },
			// Gemini only accepts "yolo" as a flag, never from this file.
			approval: { path: ['general', 'defaultApprovalMode'], values: { ask: 'default', edits: 'auto_edit' } },
			mcp: { path: ['mcpServers'], ...mcp.gemini }
		}
	},
	{
		id: 'qwen',
		label: 'Qwen Code',
		vendor: 'Alibaba',
		homepage: 'https://qwenlm.github.io/qwen-code-docs/',
		defaultModel: 'default',
		models: ['default'],
		binary: 'qwen',
		installHint: 'npm install -g @qwen-code/qwen-code',
		install: { npm: ['@qwen-code/qwen-code'] },
		credentialEnv: ['OPENAI_API_KEY'],
		domains: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com'],
		writePaths: ['~/.qwen'],
		notes: 'Qwen Code talks to any OpenAI-compatible API. Set OPENAI_BASE_URL in its own settings and allow that domain.',
		approvals: ['ask', 'edits', 'auto'],
		args: ({ model, approval }) => [...pick('--model', model), '--approval-mode', { ask: 'default', edits: 'auto-edit', auto: 'yolo' }[approval]],
		settings: {
			file: '~/.qwen/settings.json',
			format: 'json',
			model: { path: ['model', 'name'] },
			approval: { path: ['tools', 'approvalMode'], values: { ask: 'default', edits: 'auto-edit', auto: 'yolo' } },
			mcp: { path: ['mcpServers'], ...mcp.gemini }
		}
	},
	{
		id: 'opencode',
		label: 'OpenCode',
		vendor: 'SST',
		homepage: 'https://opencode.ai/docs',
		defaultModel: 'anthropic/claude-sonnet-4-5',
		models: ['default', 'anthropic/claude-sonnet-4-5', 'openai/gpt-5.1', 'xai/grok-4'],
		binary: 'opencode',
		installHint: 'npm install -g opencode-ai',
		install: { npm: ['opencode-ai'] },
		credentialEnv: ['ANTHROPIC_API_KEY'],
		domains: ['api.anthropic.com', 'models.dev'],
		writePaths: ['~/.local/share/opencode', '~/.config/opencode', '~/.cache/opencode', '~/.local/state/opencode'],
		notes: 'For chats in the browser OpenCode runs a small web server inside the sandbox, so local ports are turned on for it. On Linux that server cannot be reached from outside yet: start it from a terminal there, or use macOS.',
		approvals: ['ask', 'auto'],
		args: ({ model, approval }) => [...pick('--model', model), ...(approval === 'auto' ? ['--auto'] : [])],
		sandboxNames: { sbx: 'opencode', brig: 'opencode' },
		settings: {
			file: '~/.config/opencode/opencode.json',
			alternatives: ['~/.config/opencode/opencode.jsonc'],
			format: 'json',
			model: { path: ['model'] },
			mcp: { path: ['mcp'], is: (v) => 'type' in v, ...mcp.opencode }
		},
		chat: {
			sessionEvent: 'opencode.session-id',
			createAdapter: (model) => opencodeText(model, { permissionMode: 'bypassPermissions', hostname: '127.0.0.1' })
		}
	},
	{
		id: 'copilot',
		label: 'GitHub Copilot CLI',
		vendor: 'GitHub',
		homepage: 'https://docs.github.com/copilot/concepts/agents/about-copilot-cli',
		defaultModel: 'default',
		models: ['default', 'auto'],
		binary: 'copilot',
		installHint: 'npm install -g @github/copilot',
		install: { npm: ['@github/copilot'] },
		credentialEnv: ['COPILOT_GITHUB_TOKEN'],
		domains: ['api.github.com', 'github.com', '*.githubcopilot.com'],
		writePaths: ['~/.copilot'],
		approvals: ['ask', 'edits', 'auto'],
		args: ({ model, approval }) => [...pick('--model', model), ...(approval === 'auto' ? ['--allow-all'] : approval === 'edits' ? ['--allow-tool=write'] : [])],
		sandboxNames: { sbx: 'copilot' },
		settings: {
			file: '~/.copilot/settings.json',
			format: 'json',
			model: { path: ['model'] },
			approval: { path: ['defaultPermissionMode'], values: { ask: 'manual', auto: 'allow-all' } },
			mcp: { file: '~/.copilot/mcp-config.json', path: ['mcpServers'], ...mcp.standard({ stdioType: 'local', extra: { tools: ['*'] } }) }
		}
	},
	{
		id: 'grok-build',
		label: 'Grok Build',
		vendor: 'xAI',
		homepage: 'https://docs.x.ai/build',
		defaultModel: 'grok-build',
		models: ['default', 'grok-build', 'grok-build-0.1', 'composer-2.5'],
		binary: 'grok',
		installHint: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash',
		credentialEnv: ['XAI_API_KEY'],
		domains: ['api.x.ai'],
		writePaths: ['~/.grok'],
		approvals: ['ask', 'auto'],
		args: ({ model, approval }) => [...pick('--model', model), ...(approval === 'auto' ? ['--always-approve'] : [])],
		sandboxNames: { brig: 'grok' },
		settings: {
			file: '~/.grok/config.toml',
			format: 'toml',
			model: { path: ['models', 'default'] },
			mcp: { path: ['mcp_servers'], ...mcp.toml('headers') }
		},
		chat: {
			sessionEvent: 'grok-build.session-id',
			createAdapter: (model) => grokBuildText(model, { permissionMode: 'bypassPermissions', authMode: 'api-key' })
		}
	},
	{
		id: 'pi',
		label: 'Pi',
		vendor: 'Earendil',
		homepage: 'https://pi.dev',
		defaultModel: 'default',
		models: ['default'],
		binary: 'pi',
		installHint: 'npm install -g @earendil-works/pi-coding-agent pi-acp',
		install: { npm: ['@earendil-works/pi-coding-agent'] },
		credentialEnv: ['ANTHROPIC_API_KEY'],
		domains: ['api.anthropic.com'],
		writePaths: ['~/.pi'],
		notes: "Pi never asks before it acts. In chats it picks its model from its own settings. Add the matching provider's API domain and key.",
		approvals: ['auto'],
		args: ({ model }) => pick('--model', model),
		sandboxNames: { brig: 'pi' },
		settings: {
			file: '~/.pi/agent/settings.json',
			format: 'json',
			model: { path: ['defaultModel'] },
			mcp: { file: '~/.pi/agent/mcp.json', path: ['mcpServers'], ...mcp.standard() }
		},
		chat: {
			binary: 'pi-acp',
			sessionEvent: 'pi.session-id',
			createAdapter: (model) => piAcp(model) as unknown as AnyTextAdapter
		}
	},
	{
		id: 'crush',
		label: 'Crush',
		vendor: 'Charm',
		homepage: 'https://github.com/charmbracelet/crush',
		defaultModel: 'default',
		models: ['default'],
		binary: 'crush',
		installHint: 'npm install -g @charmland/crush',
		install: { npm: ['@charmland/crush'] },
		credentialEnv: ['ANTHROPIC_API_KEY'],
		domains: ['api.anthropic.com', 'catwalk.charm.land'],
		writePaths: ['~/.config/crush', '~/.local/share/crush'],
		notes: 'Crush picks its model inside the app, or from its own settings.',
		approvals: ['ask', 'auto'],
		args: ({ approval }) => (approval === 'auto' ? ['--yolo'] : ['--normal']),
		settings: {
			file: '~/.config/crush/crush.json',
			format: 'json',
			approval: { path: ['options', 'default_mode'], values: { ask: 'normal', auto: 'yolo' } },
			mcp: { path: ['mcp'], ...mcp.standard({ stdioType: 'stdio', disabledKey: 'disabled' }) }
		}
	},
	{
		id: 'droid',
		label: 'Droid',
		vendor: 'Factory',
		homepage: 'https://docs.factory.ai/cli/getting-started/overview',
		defaultModel: 'default',
		models: ['default'],
		binary: 'droid',
		installHint: 'npm install -g droid',
		install: { npm: ['droid'] },
		credentialEnv: ['FACTORY_API_KEY'],
		domains: ['*.factory.ai'],
		writePaths: ['~/.factory'],
		notes: 'Droid picks its model inside the app, or from its own settings.',
		approvals: ['ask', 'edits', 'auto'],
		args: ({ approval }) => (approval === 'ask' ? [] : ['--auto', approval === 'auto' ? 'high' : 'low']),
		sandboxNames: { sbx: 'droid' },
		settings: {
			file: '~/.factory/settings.json',
			format: 'json',
			model: { path: ['model'] },
			approval: { path: ['sessionDefaultSettings', 'autonomyLevel'], values: { ask: 'off', edits: 'low', auto: 'high' } },
			mcp: { file: '~/.factory/mcp.json', path: ['mcpServers'], ...mcp.standard({ stdioType: 'stdio', disabledKey: 'disabled' }) }
		}
	},
	{
		id: 'goose',
		label: 'goose',
		vendor: 'Block',
		homepage: 'https://goose-docs.ai',
		defaultModel: 'default',
		models: ['default'],
		binary: 'goose',
		installHint: 'brew install block-goose-cli   # or see https://goose-docs.ai',
		credentialEnv: ['ANTHROPIC_API_KEY'],
		domains: ['api.anthropic.com'],
		writePaths: ['~/.config/goose', '~/.local/share/goose', '~/.local/state/goose'],
		notes: 'goose works with many providers. Set one up with `goose configure`, then allow its API domain here.',
		approvals: ['ask', 'edits', 'auto'],
		args: () => ['session'],
		launchEnv: ({ model, approval }) => ({
			GOOSE_MODE: { ask: 'approve', edits: 'smart_approve', auto: 'auto' }[approval],
			...(model ? { GOOSE_MODEL: model } : {})
		}),
		settings: {
			file: '~/.config/goose/config.yaml',
			format: 'yaml',
			approval: { path: ['GOOSE_MODE'], values: { ask: 'approve', edits: 'smart_approve', auto: 'auto' } },
			mcp: { path: ['extensions'], is: (v) => v.type === 'stdio' || v.type === 'streamable_http', ...mcp.goose }
		}
	},
	{
		id: 'amp',
		label: 'Amp',
		vendor: 'Amp',
		homepage: 'https://ampcode.com/docs',
		defaultModel: 'default',
		models: ['default'],
		binary: 'amp',
		installHint: 'npm install -g @ampcode/cli',
		install: { npm: ['@ampcode/cli'] },
		credentialEnv: ['AMP_API_KEY'],
		domains: ['ampcode.com', '*.ampcode.com'],
		writePaths: ['~/.config/amp', '~/.local/share/amp', '~/.cache/amp'],
		notes: 'Amp chooses the model for each task itself. Whether it asks first is set in its own settings.',
		approvals: ['ask'],
		args: () => [],
		settings: {
			file: '~/.config/amp/settings.json',
			alternatives: ['~/.config/amp/settings.jsonc'],
			format: 'json',
			mcp: { path: ['amp.mcpServers'], ...mcp.standard() }
		}
	},
	{
		id: 'aider',
		label: 'Aider',
		vendor: 'Aider',
		homepage: 'https://aider.chat/docs',
		defaultModel: 'default',
		models: ['default', 'sonnet', 'opus'],
		binary: 'aider',
		installHint: 'python -m pip install aider-install && aider-install',
		install: {
			run: [
				'apt-get update && apt-get install -y --no-install-recommends pipx && rm -rf /var/lib/apt/lists/*',
				'PIPX_HOME=/opt/pipx PIPX_BIN_DIR=/usr/local/bin pipx install aider-chat'
			]
		},
		credentialEnv: ['ANTHROPIC_API_KEY'],
		domains: ['api.anthropic.com'],
		writePaths: ['~/.aider'],
		notes: 'Aider also writes .aider* files in the project folder.',
		approvals: ['ask', 'auto'],
		args: ({ model, approval }) => [...pick('--model', model), ...(approval === 'auto' ? ['--yes-always'] : [])],
		settings: { file: '~/.aider.conf.yml', format: 'yaml', model: { path: ['model'] } }
	}
];
