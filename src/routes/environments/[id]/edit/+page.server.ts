import { Effect } from 'effect';
import { newEnvironmentStart } from '#lib/server/baseline.ts';
import { formData } from '#lib/server/form-data.ts';
import { page } from '#lib/server/http.ts';
import { Store } from '#lib/server/store.ts';

export const load = ({ params }) =>
	page(
		'page.environment.edit',
		Effect.gen(function* () {
			const store = yield* Store;
			const env = yield* store.getEnvironment(params.id);
			return { ...formData(env), environment: yield* store.toView(env), baseline: yield* newEnvironmentStart };
		})
	);
