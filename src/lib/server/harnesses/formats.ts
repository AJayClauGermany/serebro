// Changing one value in a settings file without touching the rest of it: comments, order,
// unknown settings and layout stay as they are.
//
// Every edit is checked: the result is read back and must differ from the original in that one
// value only. If it does not, nothing is written.

import { isDeepStrictEqual } from 'node:util';
import * as toml from '@decimalturn/toml-patch';
import * as jsonc from 'jsonc-parser';
import * as yaml from 'yaml';
import type { SettingsFormat } from '../plugins/api.ts';

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parse(format: SettingsFormat, text: string): Tree {
	if (!text.trim()) return {};
	let value: unknown;
	if (format === 'json') {
		const errors: jsonc.ParseError[] = [];
		value = jsonc.parse(text, errors, { allowTrailingComma: true });
		if (errors.length) throw new Error(`not valid JSON (${jsonc.printParseErrorCode(errors[0].error)} at position ${errors[0].offset})`);
	} else if (format === 'yaml') value = yaml.parse(text) ?? {};
	else value = toml.parse(text);
	if (!isTree(value)) throw new Error('expected settings with names');
	return value;
}

export function get(tree: Tree, path: string[]): unknown {
	let cur: unknown = tree;
	for (const key of path) {
		if (!isTree(cur) || !Object.hasOwn(cur, key)) return undefined;
		cur = cur[key];
	}
	return cur;
}

function put(tree: Tree, path: string[], value: unknown): Tree {
	const [key, ...rest] = path;
	const copy = { ...tree };
	if (rest.length) copy[key] = put(isTree(copy[key]) ? (copy[key] as Tree) : {}, rest, value);
	else if (value === undefined) delete copy[key];
	else copy[key] = value;
	return copy;
}

/** Empty tables and missing ones mean the same. Removing the last entry may leave either. */
const prune = (v: unknown): unknown =>
	Array.isArray(v)
		? v.map(prune)
		: isTree(v) && !(v instanceof Date)
		? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, prune(x)] as const).filter(([, x]) => !(isTree(x) && Object.keys(x).length === 0)))
		: v;

function editJson(text: string, path: string[], value: unknown) {
	const source = text.trim() ? text : '{}\n';
	const indent = /^([ \t]+)\S/m.exec(source)?.[1] ?? '  ';
	const formattingOptions = { insertSpaces: !indent.includes('\t'), tabSize: indent.includes('\t') ? 1 : indent.length, eol: source.includes('\r\n') ? '\r\n' : '\n' };
	return jsonc.applyEdits(source, jsonc.modify(source, path, value, { formattingOptions }));
}

function editYaml(text: string, path: string[], value: unknown) {
	const doc = yaml.parseDocument(text);
	if (doc.contents === null) doc.contents = doc.createNode({}) as never;
	if (value === undefined) doc.deleteIn(path);
	else {
		// Change the value in place where there is one, so a comment next to it stays.
		const old = doc.getIn(path, true);
		if (yaml.isScalar(old) && !isTree(value) && !Array.isArray(value)) old.value = value;
		else doc.setIn(path, doc.createNode(value));
	}
	return doc.toString({ lineWidth: 0 });
}

const tomlKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k));

/** `[a.b]` with its values, and nested tables under headers of their own. */
function tomlTable(path: string[], table: Tree): string {
	const own = Object.entries(table).filter(([, v]) => !isTree(v));
	const nested = Object.entries(table).filter(([, v]) => isTree(v));
	return [
		`[${path.map(tomlKey).join('.')}]`,
		...own.map(([k, v]) => `${tomlKey(k)} = ${JSON.stringify(v)}`),
		...nested.map(([k, v]) => `\n${tomlTable([...path, k], v as Tree)}`)
	].join('\n');
}

function editToml(text: string, tree: Tree, path: string[], value: unknown) {
	// A new table goes at the end, the way a person would add it.
	if (isTree(value) && get(tree, path) === undefined) return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${tomlTable(path, value)}\n`;
	return toml.patch(text, put(tree, path, value));
}

/** Set one value, or remove it with `undefined`. Throws instead of returning a file that is wrong. */
export function set(format: SettingsFormat, text: string, path: string[], value: unknown): string {
	const before = parse(format, text);
	const want = put(before, path, value);
	const after = format === 'json' ? editJson(text, path, value) : format === 'yaml' ? editYaml(text, path, value) : editToml(text, before, path, value);
	if (!isDeepStrictEqual(prune(parse(format, after)), prune(want))) throw new Error('this file is laid out in a way Serebro cannot change safely. Edit it by hand.');
	return after;
}
