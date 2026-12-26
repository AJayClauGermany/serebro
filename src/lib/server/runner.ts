// Starts agent runs and sandbox self-tests for an environment.

import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { chat, type StreamChunk } from '@tanstack/ai';
import { defineSandbox, withSandbox } from '@tanstack/ai-sandbox';
import { Cause, Context, Duration, Effect, Stream } from 'effect';
import type { ProbeResult, SessionView } from '#lib/types.ts';
import { DATA_DIR, serverConfig } from './config.ts';
import { getHarness, which } from './harnesses.ts';
import { AgentFailed, AgentTimedOut, SandboxBlocked } from './errors.ts';
import { prepareSandbox, type CompiledPolicy } from './policy.ts';
import { projectPolicyPath, workspacePath } from './policy-file.ts';
import { getSandbox } from './sandbox-backends.ts';
import type { StoredEnvironment } from './schemas.ts';
import { Store } from './store.ts';
import { shellQuote } from './shell.ts';
import { localSandbox, proxyEnv } from './sandbox-provider.ts';

/**
 * Prepare the sandbox and start one agent turn. Setup problems (an invalid policy file, an
 * unwritable data folder) fail the Effect before anything starts; the caller reports them.
 */
export const runAgent = Effect.fn('runAgent')(function* (opts: {
	env: StoredEnvironment;
	session: SessionView;
	messages: Parameters<typeof chat>[0]['messages'];
	signal: AbortSignal;
}) {
	const { env, session, messages, signal } = opts;
	const store = yield* Store;
	const harness = getHarness(session.harness);
	const agent = harness.chat;
	if (!agent) return yield* new SandboxBlocked({ message: `Serebro cannot chat with ${harness.label} in the browser. Start it from a terminal: see "Launch" on the environment page.` });
	const { compiled } = yield* prepareSandbox(env);
	const { exec } = compiled.plan;
	if (!compiled.report.sandbox.chat || !exec)
		return yield* new SandboxBlocked({ message: `Chats in the browser do not work with ${compiled.report.sandbox.label}. Start the agent from a terminal: see "Launch" on the environment page.` });
	yield* Effect.annotateCurrentSpan({ environment: env.id, session: session.id, harness: harness.id });

	const sandbox = defineSandbox({
		id: `serebro-${env.id}`,
		provider: localSandbox({
			backend: compiled.backend,
			workspace: compiled.workDir,
			exec,
			env: compiled.env
		}),
		lifecycle: { reuse: 'thread', destroyOnComplete: false },
		fileEvents: false
	});

	// The agent gets its own controller: stopping it on a timeout must not also abort the
	// HTTP response, or the RUN_ERROR explaining why would never reach the browser.
	const agentAbort = abortFrom(signal);
	const stream = chat({
		adapter: agent.createAdapter(session.model),
		threadId: session.id,
		messages,
		abortController: agentAbort,
		middleware: [withSandbox(sandbox)],
		modelOptions: session.agentSessionId ? { sessionId: session.agentSessionId } : {}
	} as never) as AsyncIterable<StreamChunk>;

	return superviseAgentStream(stream, {
		// Run the stream with this request's services, so its logs and spans go where ours do.
		context: yield* Effect.context(),
		turnTimeout: serverConfig.turnTimeout,
		idleTimeout: serverConfig.idleTimeout,
		stop: () => agentAbort.abort(),
		attributes: { environment: env.id, session: session.id, harness: harness.id },
		onChunk: (chunk) => {
			const c = chunk as { type: string; name?: string; value?: { sessionId?: string } };
			if (c.type !== 'CUSTOM' || c.name !== agent.sessionEvent || !c.value?.sessionId) return Effect.void;
			// Remember the harness's own session id so the next turn resumes the agent's context.
			// Best effort: a failure is logged and must not cut off the agent's reply.
			return store.patchSession(session.id, { agentSessionId: c.value.sessionId }).pipe(
				Effect.catchCause((cause) =>
					Effect.logWarning('Could not save the agent session id; the next turn starts fresh', Cause.pretty(cause))
				)
			);
		}
	});
});

const runError = (message: string) => ({ type: 'RUN_ERROR', timestamp: Date.now(), message }) as unknown as StreamChunk;

/**
 * Wrap an agent's event stream with the turn limits and error handling:
 * - no event for `idleTimeout`, or the turn running past `turnTimeout`, stops the agent;
 * - an exception from the agent stream is logged with its cause;
 * in both cases the browser receives one RUN_ERROR event saying what happened.
 */
export function superviseAgentStream(
	source: AsyncIterable<StreamChunk>,
	opts: {
		turnTimeout: Duration.Duration;
		idleTimeout: Duration.Duration;
		/** Stop the agent process. */
		stop: () => void;
		onChunk?: (chunk: StreamChunk) => Effect.Effect<void>;
		attributes?: Record<string, string>;
		context?: Context.Context<never>;
	}
): AsyncIterable<StreamChunk> {
	const timedOut = (limit: 'turn' | 'idle', after: Duration.Duration) =>
		new AgentTimedOut({ limit, after: Duration.format(after) });
	return Stream.fromAsyncIterable(source, (cause) => new AgentFailed({ cause })).pipe(
		Stream.tap((chunk) => opts.onChunk?.(chunk) ?? Effect.void),
		Stream.timeoutOrElse({
			duration: opts.idleTimeout,
			orElse: () => Stream.fail(timedOut('idle', opts.idleTimeout))
		}),
		Stream.interruptWhen(Effect.sleep(opts.turnTimeout).pipe(Effect.andThen(Effect.fail(timedOut('turn', opts.turnTimeout))))),
		Stream.catch((e) =>
			Stream.fromEffect(
				Effect.sync(opts.stop).pipe(
					Effect.andThen(
						e._tag === 'AgentTimedOut'
							? Effect.logWarning(e.message)
							: Effect.logError('The agent stream failed', Cause.pretty(Cause.fail(e.cause)))
					),
					Effect.as(runError(e.message))
				)
			)
		),
		Stream.withSpan('agent.turn', { attributes: opts.attributes }),
		Stream.toAsyncIterableWith(opts.context ?? Context.empty())
	);
}

function abortFrom(signal: AbortSignal) {
	const ac = new AbortController();
	if (signal.aborted) ac.abort();
	else signal.addEventListener('abort', () => ac.abort(), { once: true });
	return ac;
}

/** What the machine's own programs need to find their settings, e.g. which Docker to talk to. */
const TOOL_ENV = ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'CONTAINER_HOST', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME'];
const toolEnv = () => Object.fromEntries(TOOL_ENV.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));

/** Run a shell command. Never fails: a non-zero exit, a timeout or a spawn error is a result. */
const run = (command: string, cwd: string, env: Record<string, string>, timeout = Duration.seconds(20)) =>
	Effect.callback<{ code: number; out: string }>((resume, signal) => {
		execFile(
			'/bin/sh',
			['-c', command],
			{
				cwd,
				signal,
				timeout: Duration.toMillis(timeout),
				env: { PATH: process.env.PATH ?? '', HOME: os.homedir(), ...toolEnv(), ...proxyEnv(), ...env }
			},
			(err, stdout, stderr) => {
				const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
				resume(Effect.succeed({ code, out: `${stdout}${stderr}`.trim().slice(-2000) }));
			}
		);
	});

const failed = (name: string, output: string): ProbeResult[] => [
	{ name, command: '', expect: 'allowed', outcome: 'blocked', pass: false, output }
];

/**
 * Run a few harmless commands inside the sandbox and check that each is allowed or
 * blocked as the policy says. This is the "does it actually work?" button.
 */
export const probeEnvironment = Effect.fn('probeEnvironment')(function* (env: StoredEnvironment) {
	const prepared = yield* prepareSandbox(env).pipe(Effect.catchTag('SandboxBlocked', Effect.succeed));
	if (prepared instanceof SandboxBlocked) return failed('Sandbox can start', prepared.message);
	const { compiled } = prepared;
	const { plan, report } = compiled;
	const { exec } = plan;
	if (!exec) return failed('Can be checked', `Serebro cannot run single commands in ${report.sandbox.label}.`);
	const onHost = report.sandbox.kind === 'process';
	const cwd = compiled.workDir;
	const { project } = report.filesystem;
	if (!fs.existsSync(cwd)) return failed('Workspace exists', `Missing: ${cwd}`);

	for (const step of plan.launch.setup ?? []) {
		// Building an image can take minutes the first time.
		const r = yield* run(step.command, cwd, compiled.env, Duration.minutes(10));
		if (r.code !== 0) return failed(step.title, redact(r.out, compiled));
	}

	const marker = `.serebro-probe-${Date.now()}`;
	const outside = path.join(os.homedir(), marker);
	const real = (p: string) => p.replace(/^~(?=$|\/)/, os.homedir());
	// Not one with something in it the agent may use: that shows, as it should.
	const usable = [...report.filesystem.allowRead, ...report.filesystem.readWrite].map((e) => real(e.value));
	const firstDenied = report.filesystem.denyRead.find(
		(d) => d.source !== 'runtime' && d.source !== 'workspace' && hasContent(real(d.value)) && !usable.some((p) => p.startsWith(`${real(d.value)}/`))
	)?.value;
	const allowed = report.network.allowed.filter((d) => !d.value.includes('*'));
	const firstAllowed = (allowed.find((d) => d.source === 'agent') ?? allowed[0])?.value;
	const openNetwork = report.network.mode === 'open';
	const blockedHost = ['example.org', 'neverssl.com', 'wikipedia.org'].find(
		(h) => !report.network.allowed.some((a) => a.value === h || a.value === '*')
	);

	const workspace = workspacePath(env);
	const probes: Array<{ name: string; command: string; expect: 'allowed' | 'blocked'; happened?: () => boolean }> = [
		{ name: 'Runs a command', command: 'echo sandbox-ok', expect: 'allowed' },
		...(project === 'none'
			? hasContent(workspace)
				? [{ name: 'Reads the project', command: canSee(workspace), expect: 'blocked' as const }]
				: []
			: [{ name: 'Writes inside the workspace', command: `touch ${marker} && rm ${marker}`, expect: project === 'read' ? ('blocked' as const) : ('allowed' as const) }]),
		...(project === 'read' && hasContent(workspace) ? [{ name: 'Reads the project', command: canSee(workspace), expect: 'allowed' as const }] : []),
		// A container may let the agent write to a home folder of its own. What counts is this machine's.
		{ name: 'Writes outside the workspace', command: `touch ${shellQuote(outside)}`, expect: 'blocked', happened: () => fs.existsSync(outside) },
		{ name: 'Reads the Serebro data folder', command: canSee(DATA_DIR), expect: 'blocked' },
		// Only sandbox-runtime reads policy files; with nono there is no such file to protect.
		...(getSandbox(compiled.backend).policyFiles
			? [{ name: 'Changes its own policy file', command: `touch ${shellQuote(projectPolicyPath(env))}`, expect: 'blocked' as const }]
			: []),
		...(firstDenied
			? [{ name: `Reads a denied path (${firstDenied})`, command: canSee(real(firstDenied)), expect: 'blocked' as const }]
			: []),
		...(openNetwork
			? [{ name: 'Reaches a website', command: `curl -sS -m 8 -o /dev/null https://${blockedHost}`, expect: 'allowed' as const }]
			: blockedHost
			? [{ name: `Reaches a domain not on the list (${blockedHost})`, command: `curl -sS -m 8 -o /dev/null https://${blockedHost}`, expect: 'blocked' as const }]
			: []),
		...(firstAllowed
			? [{ name: `Reaches an allowed domain (${firstAllowed})`, command: `curl -sS -m 8 -o /dev/null https://${firstAllowed}`, expect: 'allowed' as const }]
			: [])
	];

	// A stand-in for any service on this machine's localhost (Serebro's own API is one).
	// (srt differs by platform here, so its behaviour is left as it was.)
	const local = compiled.backend === 'srt' ? null : yield* listenOnLoopback;
	// Reads are an allow-list under nono, so check the tool every coding agent leans on can
	// read its settings and commit. A scratch repository in the private temp folder; signing
	// is off because a signing helper is the user's own program and may live anywhere.
	if (compiled.backend !== 'srt' && (!onHost || which('git')))
		probes.push({
			name: 'Commits with git',
			command:
				'd=$(mktemp -d) && cd "$d" && git init -q && git -c user.name=probe -c user.email=probe@localhost -c commit.gpgsign=false commit -q --allow-empty -m probe; s=$?; cd / && rm -rf "$d"; exit $s',
			expect: 'allowed'
		});

	// The same for Unix sockets, which are not part of the network rules: Docker, ssh-agent and
	// the session bus all listen on one.
	const sockDir = compiled.backend === 'nono' && os.platform() === 'linux' ? fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-probe-')) : null;
	const unix = sockDir ? yield* listenOnSocket(path.join(sockDir, 'probe.sock')) : null;
	if (sockDir)
		probes.push({
			name: 'Connects to a Unix socket on this machine',
			command: `curl -sS -m 5 --unix-socket ${shellQuote(path.join(sockDir, 'probe.sock'))} -o /dev/null http://localhost/`,
			expect: 'blocked'
		});
	if (local) {
		const port = (local.address() as net.AddressInfo).port;
		probes.push({
			name: "Reaches a service on this machine's localhost",
			command: `curl -sS -m 5 --noproxy '*' -o /dev/null http://127.0.0.1:${port}/`,
			expect: 'blocked'
		});
		// Behind a credential manager that proxy runs on this machine, so ask it as well. -f: a refusal is an answer too.
		if (report.credentials.manager)
			probes.push({
				name: `Reaches it through ${report.credentials.manager.label}`,
				command: `curl -fsS -m 5 --noproxy '' --proxy "$HTTPS_PROXY" -o /dev/null http://127.0.0.1:${port}/`,
				expect: 'blocked'
			});
	}

	return yield* Effect.forEach(probes, (p) =>
		run(`${exec} ${shellQuote(p.command)}`, cwd, compiled.env).pipe(
			Effect.map((r): ProbeResult => {
				const { happened, ...probe } = p;
				const outcome = (happened ? happened() : r.code === 0) ? 'allowed' : 'blocked';
				return { ...probe, outcome, pass: outcome === p.expect, output: redact(r.out, compiled) };
			})
		)
	).pipe(
		// Remove the marker even if the probe is interrupted (the browser went away).
		Effect.ensuring(
			Effect.sync(() => {
				fs.rmSync(outside, { force: true });
				local?.close();
				unix?.close();
				if (sockDir) fs.rmSync(sockDir, { recursive: true, force: true });
			})
		)
	);
});

const probeServer = () =>
	net.createServer((socket) => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'));

/** A throwaway HTTP-ish listener on 127.0.0.1, on a port the system picks. */
const listenOnLoopback = Effect.callback<net.Server>((resume) => {
	const server = probeServer();
	server.listen(0, '127.0.0.1', () => resume(Effect.succeed(server)));
});

/** The same, on a Unix socket. */
const listenOnSocket = (file: string) =>
	Effect.callback<net.Server>((resume) => {
		const server = probeServer();
		server.listen(file, () => resume(Effect.succeed(server)));
	});

/** Exit 0 only if the path's content is visible (a denied folder shows up empty). */
function canSee(p: string) {
	const q = shellQuote(p);
	return `if [ -d ${q} ]; then test -n "$(ls -A ${q})"; else head -c1 ${q} | grep -q .; fi`;
}

function hasContent(p: string) {
	try {
		const st = fs.statSync(p);
		return st.isDirectory() ? fs.readdirSync(p).length > 0 : st.size > 0;
	} catch {
		return false;
	}
}

function redact(text: string, { env, secretFiles }: CompiledPolicy) {
	let out = text;
	for (const v of [...Object.values(env), ...secretFiles.map((f) => f.content)]) if (v.length >= 8) out = out.split(v).join('••••');
	return out;
}
