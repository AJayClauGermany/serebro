import { Effect } from 'effect';
import { baselineFrom, compareWithBaseline, formatBaseline, LOCKED_DOWN, readBaseline, sandboxesFor } from '#lib/server/baseline.ts';
import { InvalidInput } from '#lib/server/errors.ts';
import { page } from '#lib/server/http.ts';
import { compileFor } from '#lib/server/policy.ts';
import { Store } from '#lib/server/store.ts';

/** With `?from=<environment id>` the draft is made from that environment. */
export const load = ({ url }) =>
	page(
		'page.baseline',
		Effect.gen(function* () {
			const store = yield* Store;
			const { path, content, error, baseline } = yield* readBaseline;
			const from = url.searchParams.get('from');
			let draft: { name: string; content: string; left: string[] } | null = null;
			if (from) {
				const env = yield* store.getEnvironment(from);
				const made = baselineFrom(env, yield* compileFor(env));
				if (!made) return yield* new InvalidInput({ message: `The policy file of "${env.name}" is not valid. Fix it first.` });
				draft = { name: env.name, content: formatBaseline(made.baseline), left: made.left };
			}
			return {
				path,
				content,
				error,
				draft,
				lockedDown: formatBaseline(LOCKED_DOWN),
				sandboxes: baseline ? yield* Effect.sync(() => sandboxesFor(baseline)) : [],
				environments: yield* Effect.forEach(yield* store.listEnvironments, (env) =>
					compileFor(env).pipe(
						Effect.map((compiled) => ({
							id: env.id,
							name: env.name,
							more: baseline ? compareWithBaseline(env, compiled, baseline).filter((d) => d.kind === 'looser').map((d) => d.title) : null
						}))
					)
				)
			};
		})
	);
