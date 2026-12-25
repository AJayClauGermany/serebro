// Write the script that starts this environment from a terminal.
import { Effect } from 'effect';
import { api } from '#lib/server/http.ts';
import { prepareLaunch } from '#lib/server/launch.ts';
import { Store } from '#lib/server/store.ts';

export const POST = ({ params }) =>
	api(
		'api.environments.launch',
		Effect.gen(function* () {
			return yield* prepareLaunch(yield* (yield* Store).getEnvironment(params.id));
		})
	);
