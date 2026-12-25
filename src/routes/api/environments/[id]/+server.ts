import { Effect } from 'effect';
import { api, requestJson } from '#lib/server/http.ts';
import { refreshLaunch } from '#lib/server/launch.ts';
import { compileFor } from '#lib/server/policy.ts';
import { decodeEnvironmentInput } from '#lib/server/schemas.ts';
import { Store } from '#lib/server/store.ts';

export const GET = ({ params }) =>
	api(
		'api.environments.get',
		Effect.gen(function* () {
			const store = yield* Store;
			const env = yield* store.getEnvironment(params.id);
			return { environment: yield* store.toView(env), access: (yield* compileFor(env)).report };
		})
	);

export const PUT = ({ params, request }) =>
	api(
		'api.environments.update',
		Effect.gen(function* () {
			const store = yield* Store;
			const input = yield* requestJson(request).pipe(Effect.flatMap(decodeEnvironmentInput));
			const env = yield* store.updateEnvironment(params.id, input);
			// The environment is saved either way. A script that could not be rewritten shows as out of date.
			yield* refreshLaunch(env).pipe(Effect.catch((e) => Effect.logWarning('Could not refresh the launch script', e.message)));
			return yield* store.toView(env);
		})
	);

export const DELETE = ({ params }) =>
	api('api.environments.delete', Store.use((s) => s.deleteEnvironment(params.id)));
