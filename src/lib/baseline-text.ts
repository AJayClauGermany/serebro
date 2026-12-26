// The baseline as text. TOML is what people write, JSON is accepted too. Used by the server and
// by the editor on the Baseline page.
import * as toml from '@decimalturn/toml-patch';

export type BaselineFormat = 'toml' | 'json';

/** A JSON file starts with {. A TOML file never does. */
export const formatOf = (text: string): BaselineFormat => (text.trimStart().startsWith('{') ? 'json' : 'toml');

/** Throws with a message for the person who wrote it. */
export function parseText(text: string): unknown {
	const format = formatOf(text);
	try {
		return format === 'json' ? JSON.parse(text) : toml.parse(text);
	} catch (e) {
		throw new Error(`This is not valid ${format.toUpperCase()}: ${e instanceof Error ? e.message : String(e)}`);
	}
}

/** Set `[area] access`, and keep the comments and layout of a TOML file. Throws if the text is not valid. */
export function setLevel(text: string, area: string, access: string): string {
	const doc = parseText(text) as Record<string, any>;
	const next = { ...doc, [area]: Object.assign({ access }, doc[area], { access }) };
	if (formatOf(text) === 'json') return `${JSON.stringify(next, null, 2)}\n`;
	// A table that is not there yet goes at the end, like a person would add it.
	if (!(area in doc)) return `${text.trimEnd()}\n\n[${area}]\naccess = ${JSON.stringify(access)}\n`;
	return toml.patch(text, next);
}

/**
 * Lines where a path has a dot but no quotes. `package.json = "none"` is valid TOML for "json in
 * the folder package", so it would hide nothing and say nothing.
 */
export function unquotedPaths(text: string): number[] {
	const out: number[] = [];
	let table: string[] = [];
	text.split('\n').forEach((raw, i) => {
		const line = raw.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""').replace(/#.*/, '');
		const header = /^\s*\[([^[\]]*)\]/.exec(line);
		if (header) {
			table = header[1].split('.').map((s) => s.trim());
			return;
		}
		const key = /^\s*((?:[\w-]+|"")(?:\s*\.\s*(?:[\w-]+|""))*)\s*=/.exec(line)?.[1].split('.').map((s) => s.trim()) ?? [];
		const at = [...table, ...key];
		if (at[0] !== 'files' || at[1] !== 'paths') return;
		if (at.length - Math.max(2, table.length) > 1 || /[{,]\s*(?:[\w-]+|"")\s*\.\s*(?:[\w-]+|"")(?:\s*\.\s*(?:[\w-]+|""))*\s*=/.test(line)) out.push(i + 1);
	});
	return out;
}
