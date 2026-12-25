// Change a coding agent's own settings file.
import { Effect } from 'effect';
import { NotFound } from '#lib/server/errors.ts';
import { changeSettings, readSettings } from '#lib/server/harnesses/settings.ts';
import { api, requestJson } from '#lib/server/http.ts';
import { findHarness } from '#lib/server/plugins/registry.ts';
import { decodeBody, HarnessSettingsBody } from '#lib/server/schemas.ts';

const agent = (id: string) =>
	Effect.suspend(() => {
		const h = findHarness(id);
		return h ? Effect.succeed(h) : Effect.fail(new NotFound({ entity: 'Agent', id }));
	});

export const GET = ({ params }) => api('api.harnesses.get', agent(params.id).pipe(Effect.map(readSettings)));

export const PATCH = ({ params, request }) =>
	api(
		'api.harnesses.patch',
		Effect.gen(function* () {
			const h = yield* agent(params.id);
			const body = yield* requestJson(request).pipe(Effect.flatMap(decodeBody(HarnessSettingsBody)));
			return yield* changeSettings(h, body);
		})
	);
