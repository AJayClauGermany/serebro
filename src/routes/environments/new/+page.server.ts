import { Effect } from 'effect';
import { newEnvironmentStart } from '#lib/server/baseline.ts';
import { formData } from '#lib/server/form-data.ts';
import { page } from '#lib/server/http.ts';

export const load = () => page('page.environment.new', newEnvironmentStart.pipe(Effect.map((baseline) => ({ ...formData(), baseline }))));
