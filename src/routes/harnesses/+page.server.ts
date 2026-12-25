import { Effect } from 'effect';
import { getHarness, listHarnesses } from '#lib/server/harnesses.ts';
import { readSettings } from '#lib/server/harnesses/settings.ts';
import { page } from '#lib/server/http.ts';

export const load = () =>
	page(
		'page.harnesses',
		Effect.sync(() => ({
			harnesses: listHarnesses()
				.map((h) => ({ ...h, settings: readSettings(getHarness(h.id)) }))
				.sort((a, b) => +b.installed - +a.installed)
		}))
	);
