// Compile an unsaved environment form into its access report, for the live preview, and check
// which other sandboxes could enforce the same rules. With `from`, also list what is different
// from the sandbox and agent it had before. When there is a baseline, compare with that too.
import { Effect } from 'effect';
import { compareWithBaseline, readBaseline } from '#lib/server/baseline.ts';
import { api, requestJson } from '#lib/server/http.ts';
import { compileChecked } from '#lib/server/policy.ts';
import { sandboxFit } from '#lib/server/fit.ts';
import { decodeBody, decodeEnvironmentInput, PreviewFrom, type StoredEnvironment } from '#lib/server/schemas.ts';
import { Store } from '#lib/server/store.ts';
import { reviewSwitch } from '#lib/server/switch.ts';

export const POST = ({ request }) =>
	api(
		'api.preview',
		Effect.gen(function* () {
			const store = yield* Store;
			const body = (yield* requestJson(request)) as Record<string, unknown> | null;
			const id = typeof body?.id === 'string' && body.id ? body.id : 'draft';
			const input = yield* decodeEnvironmentInput({
				...body,
				name: body?.name || 'draft',
				workspace: body?.workspace || '/(workspace not set)'
			});
			const { from } = yield* decodeBody(PreviewFrom)(body);
			const secrets = { ...(id === 'draft' ? {} : yield* store.getSecrets(id)) };
			for (const c of input.credentials) if (c.value) secrets[c.name] = c.value;
			const env: StoredEnvironment = {
				...input,
				id,
				credentials: input.credentials.map(({ name, mode, injectHosts }) => ({ name, mode, injectHosts })),
				createdAt: '',
				updatedAt: ''
			};
			const compiled = yield* compileChecked(env, secrets);
			const { baseline } = yield* readBaseline;
			return {
				report: compiled.report,
				fit: sandboxFit(env, secrets),
				review: from ? reviewSwitch(env, secrets, from) : null,
				baseline: baseline && compareWithBaseline(env, compiled, baseline)
			};
		})
	);
