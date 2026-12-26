import { describe, expect, it } from 'vitest';
import type { FileAccess, PathRule } from '#lib/types.ts';
import { fromLists, placeOf, ruleFor, toLists } from './file-rules.ts';

const LEVELS: FileAccess[] = ['none', 'read', 'read-write'];
/** Every way to nest levels, `depth` deep. */
const nestings = (depth: number, root: FileAccess): FileAccess[][] =>
	depth === 0 ? [[]] : LEVELS.filter((l) => l !== root).flatMap((l) => nestings(depth - 1, l).map((rest) => [l, ...rest]));

describe('file rules', () => {
	it('come back the same from the four lists, however deep', () => {
		for (const start of ['', '~/a'])
			for (const root of LEVELS)
				for (const levels of nestings(5, root)) {
					const rules = levels.map((access, i): PathRule => ({ path: [start, 'x', ...'bcdef'.slice(0, i)].filter(Boolean).join('/'), access }));
					const [project, elsewhere] = start ? (['read-write', root] as const) : ([root, 'none'] as const);
					const back = fromLists(toLists(rules, project, elsewhere), project, elsewhere).map((r) => ({ path: r.path, access: r.access }));
					expect(back.sort((a, b) => a.path.length - b.path.length)).toEqual(rules);
				}
	});

	it('take away inside something writable, and give inside something hidden', () => {
		expect(toLists([{ path: '.env', access: 'read' }], 'read-write', 'none')).toMatchObject({ denyWrite: ['.env'], allowRead: [] });
		expect(toLists([{ path: '~/notes', access: 'read' }], 'read-write', 'none')).toMatchObject({ denyWrite: [], allowRead: ['~/notes'] });
		// Still protected when somebody opens the project up later.
		expect(toLists([{ path: '.env', access: 'read' }], 'read', 'none')).toMatchObject({ denyWrite: ['.env'] });
	});

	it('are decided by the deepest path', () => {
		const rules = [{ path: placeOf('/a/b') }, { path: placeOf('/a') }, { path: placeOf('/a/bc') }];
		expect(ruleFor(rules, '/a/b/c')?.path).toBe('/a/b');
		expect(ruleFor(rules, '/a/bcd')?.path).toBe('/a');
		expect(ruleFor(rules, '/z')).toBeUndefined();
	});
});
