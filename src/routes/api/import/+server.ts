// Read a sandbox's own config into Serebro's rules. Nothing is saved: the form shows the result.
import { Effect } from 'effect';
import { InvalidInput } from '#lib/server/errors.ts';
import { api, requestJson } from '#lib/server/http.ts';
import { getSandbox } from '#lib/server/sandbox-backends.ts';
import { decodeBody, ImportBody } from '#lib/server/schemas.ts';

export const POST = ({ request }) =>
	api(
		'api.import',
		Effect.gen(function* () {
			const { sandbox, content } = yield* requestJson(request).pipe(Effect.flatMap(decodeBody(ImportBody)));
			const reader = getSandbox(sandbox).import;
			if (!reader) return yield* new InvalidInput({ message: 'Serebro cannot import settings from that sandbox' });
			return yield* Effect.try({
				try: () => reader.parse(content),
				catch: (e) => new InvalidInput({ message: `This is not a ${reader.label}: ${e instanceof Error ? e.message : String(e)}` })
			});
		})
	);
