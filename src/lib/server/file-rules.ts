// File rules as a tree: every path has a level, and holds until a path inside it says otherwise.
// So an island (allowed) can have a lagoon (not allowed) with an island in it, and so on.
//
// An environment, and every sandbox adapter, has four lists instead. This is the way from one to
// the other, and back.

import os from 'node:os';
import path from 'node:path';
import type { FileAccess, FilesystemConfig, PathRule } from '#lib/types.ts';
import { expandHome } from './policy-file.ts';
import { isInside } from './sandboxes/mounts.ts';

export type FileLists = Pick<FilesystemConfig, 'readWrite' | 'allowRead' | 'denyRead' | 'denyWrite'>;

/** Where the project is does not matter here, only that a relative path is in it. */
const PROJECT = '/\0project';
export const placeOf = (p: string) => path.resolve(PROJECT, expandHome(p));

/** The rule that decides about a path: the deepest one around it. */
export const ruleFor = <T extends { path: string }>(rules: T[], p: string): T | undefined =>
	rules.filter((r) => isInside(p, r.path)).reduce<T | undefined>((a, b) => (a && a.path.length >= b.path.length ? a : b), undefined);

/** `project` is the level of the project folder, `elsewhere` that of everything outside it. */
export function toLists(rules: PathRule[], project: FileAccess, elsewhere: FileAccess): FileLists {
	const placed = rules.map((r) => ({ ...r, value: r.path, path: placeOf(r.path) }));
	const out: FileLists = { readWrite: [], allowRead: [], denyRead: [], denyWrite: [] };
	for (const r of placed) {
		const inProject = isInside(r.path, PROJECT);
		const around = ruleFor(placed.filter((o) => o.path !== r.path), r.path)?.access ?? (inProject ? project : elsewhere);
		if (r.access === 'read-write') out.readWrite.push(r.value);
		else if (r.access === 'none') out.denyRead.push(r.value);
		// Inside something writable, "read" takes something away. Elsewhere it gives something.
		else if (around === 'read-write') out.denyWrite.push(r.value);
		// It adds nothing now. Written down as protected, it still holds when the project is opened up later.
		else if (around === 'read' && inProject && !placed.some((o) => o.access === 'read-write' && isInside(o.path, r.path))) out.denyWrite.push(r.value);
		else out.allowRead.push(r.value);
	}
	return out;
}

/**
 * The other way. A list entry that changes nothing where it is (reading inside something writable)
 * is left out. `place` gives the absolute location of a path, returned as `at`.
 */
export function fromLists(lists: FileLists, project: FileAccess, elsewhere: FileAccess, place: (p: string) => string = placeOf): Array<PathRule & { at: string }> {
	const root = place('.');
	const found = new Map<string, PathRule & { value: string }>();
	const add = (list: string[], access: FileAccess, when: (around: FileAccess) => boolean = () => true) => {
		for (const value of [...list].sort((a, b) => place(a).length - place(b).length)) {
			const at = place(value);
			const around = ruleFor([...found.values()], at)?.access ?? (isInside(at, root) ? project : elsewhere);
			if (when(around)) found.set(at, { value, path: at, access });
		}
	};
	add(lists.readWrite, 'read-write');
	add(lists.denyRead, 'none');
	add(lists.allowRead, 'read', (around) => around !== 'read-write');
	add(lists.denyWrite, 'read', (around) => around !== 'none');
	return [...found].map(([at, { value, access }]) => ({ path: value, access, at }));
}

/** For messages and files: the shortest way to write a path that works for somebody else too. */
export const portable = (p: string, workspace: string) => {
	const abs = path.resolve(workspace, expandHome(p));
	if (abs !== workspace && isInside(abs, workspace)) return path.relative(workspace, abs);
	return isInside(abs, os.homedir()) ? path.join('~', path.relative(os.homedir(), abs)) : abs;
};
