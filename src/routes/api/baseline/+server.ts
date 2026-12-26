// Save or remove the baseline: the shared file that new environments start from.
import { Effect } from 'effect';
import { readBaseline, removeBaseline, writeBaseline } from '#lib/server/baseline.ts';
import { api, requestJson } from '#lib/server/http.ts';
import { BaselineBody, decodeBody } from '#lib/server/schemas.ts';

export const GET = () => api('api.baseline.get', readBaseline);

/** Body: { content: string } */
export const PUT = ({ request }) =>
	api('api.baseline.put', requestJson(request).pipe(Effect.flatMap(decodeBody(BaselineBody)), Effect.flatMap(({ content }) => writeBaseline(content))));

export const DELETE = () => api('api.baseline.delete', removeBaseline);
