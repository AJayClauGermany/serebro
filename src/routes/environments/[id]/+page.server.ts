import { Effect } from 'effect';
import { compareWithBaseline, readBaseline } from '#lib/server/baseline.ts';
import { formData } from '#lib/server/form-data.ts';
import { page } from '#lib/server/http.ts';
import { compileFor } from '#lib/server/policy.ts';
import { Store } from '#lib/server/store.ts';
import { getSandbox } from '#lib/server/sandbox-backends.ts';
import { getHarness, harnessInfo } from '#lib/server/harnesses.ts';
import { launchView } from '#lib/server/launch.ts';

export const load = ({ params }) =>
	page(
		'page.environment',
		Effect.gen(function* () {
			const store = yield* Store;
			const env = yield* store.getEnvironment(params.id);
			const compiled = yield* compileFor(env);
			const { harnesses, sandboxes } = formData(env);
			const { baseline, error } = yield* readBaseline;
			return {
				baseline: { name: baseline?.name ?? '', error, differences: baseline && compareWithBaseline(env, compiled, baseline) },
				harnesses,
				sandboxes,
				environment: yield* store.toView(env),
				access: compiled.report,
				launch: launchView(env, compiled),
				policyFiles: !!getSandbox(compiled.backend).policyFiles,
				harness: harnessInfo(getHarness(env.harness)),
				sessions: (yield* store.listSessions).filter((s) => s.environmentId === env.id)
			};
		})
	);
