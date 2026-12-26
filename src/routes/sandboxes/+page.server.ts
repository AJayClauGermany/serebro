import { Effect } from 'effect';
import { page } from '#lib/server/http.ts';
import { CATALOG } from '#lib/server/sandboxes/catalog.ts';
import { systemStatus } from '#lib/server/system.ts';

export const load = () =>
	page(
		'page.sandboxes',
		Effect.sync(() => {
			const { sandboxes, credentialManagers, plugins, pluginDir } = systemStatus();
			return { sandboxes, credentialManagers, plugins, pluginDir, catalog: CATALOG };
		})
	);
