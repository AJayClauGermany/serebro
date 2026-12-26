// An example Serebro plugin: one sandbox and one coding agent.
// Copy it to .serebro/plugins/ and restart Serebro.
//
// All fields are described in src/lib/server/plugins/api.ts.

/** @param {import('../../src/lib/server/plugins/load.ts').pluginHelpers} helpers */
export default ({ planMounts, line, which }) => ({
	harnesses: [
		{
			id: 'my-agent',
			label: 'My agent',
			vendor: 'Me',
			binary: 'my-agent',
			installHint: 'npm install -g my-agent',
			credentialEnv: ['MY_AGENT_KEY'],
			domains: ['api.my-agent.example'],
			writePaths: ['~/.my-agent'],
			approvals: ['ask', 'auto'],
			args: ({ model, approval }) => [...(model ? ['--model', model] : []), ...(approval === 'auto' ? ['--yes'] : [])]
		}
	],
	sandboxes: [
		{
			id: 'my-box',
			label: 'My box',
			kind: 'container',
			platforms: ['linux', 'darwin'],
			summary: 'Runs an agent with only the folders it is given.',
			// Be honest here: "no" is what you get for anything left out.
			capabilities: {
				write: { support: 'yes' },
				reads: { support: 'yes', note: 'Always' },
				offline: { support: 'yes' },
				domains: { support: 'yes' }
			},
			// It can share the project folder without letting the agent change it.
			readOnlyProject: true,
			// What it does where no rule says anything. Serebro compares these when an environment
			// moves to or from another sandbox. Leave out what you do not know.
			traits: { reads: 'listed', home: 'host', processes: 'hidden', project: 'live', tools: 'image' },
			checks: () => [{ name: 'my-box', ok: !!which('my-box'), detail: which('my-box') ?? 'not found', fix: 'Install my-box' }],
			// Pure: the same rules always give the same plan. Nothing is run here.
			compile(spec) {
				const files = planMounts(spec, { label: 'My box', hide: false, protect: false });
				const { mode, allowed, denied } = spec.network;
				const settings = {
					folders: files.mounts.map((m) => ({ path: m.path, readOnly: m.kind === 'ro' })),
					network: mode === 'open' ? 'all' : allowed
				};
				const file = `${spec.dir}/my-box.json`;
				return {
					settings,
					files: [{ name: 'my-box.json', content: JSON.stringify(settings, null, 2) }],
					// The important part. Name every rule this sandbox cannot enforce, and Serebro
					// will refuse to start the environment instead of quietly ignoring the rule.
					unenforceable: [
						...files.unenforceable,
						...denied.map((d) => `${d} cannot be blocked on its own.`),
						...spec.credentials.masked.map((m) => `${m.name} cannot be masked.`)
					],
					warnings: files.warnings,
					dropped: files.dropped,
					createDirs: files.createDirs,
					mustBeMissing: files.mustBeMissing,
					filesNote: 'Nothing else from this machine is in the box.',
					launch: { run: line('my-box', 'run', '--config', file, '--', ...spec.argv) }
				};
			}
		}
	]
});
