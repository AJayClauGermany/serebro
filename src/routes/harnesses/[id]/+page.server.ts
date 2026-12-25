import { Effect } from 'effect';
import { NotFound } from '#lib/server/errors.ts';
import { harnessInfo } from '#lib/server/harnesses.ts';
import { readSettings } from '#lib/server/harnesses/settings.ts';
import { page } from '#lib/server/http.ts';
import { allHarnesses, findHarness } from '#lib/server/plugins/registry.ts';

export const load = ({ params }) =>
	page(
		'page.harness',
		Effect.gen(function* () {
			const h = findHarness(params.id);
			const settings = h && readSettings(h);
			if (!h || !settings) return yield* new NotFound({ entity: 'Agent', id: params.id });
			return {
				harness: harnessInfo(h),
				settings,
				/** Other agents with MCP servers that could be copied here. */
				others: allHarnesses().flatMap(({ plugin }) => {
					const servers = plugin.id === h.id ? [] : (readSettings(plugin)?.mcp ?? []);
					return servers.length ? [{ id: plugin.id, label: plugin.label, servers: servers.map((s) => s.name) }] : [];
				})
			};
		})
	);
