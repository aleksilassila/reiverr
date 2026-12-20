import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';
import { _, LANGUAGES, locale } from './i18n';
import en from './lang/en.json';

function keysOf(messages: object, prefix = ''): string[] {
	return Object.entries(messages).flatMap(([key, value]) =>
		typeof value === 'object' ? keysOf(value, `${prefix}${key}.`) : [`${prefix}${key}`]
	);
}

const englishKeys = new Set(keysOf(en));
const languageFiles = import.meta.glob<object>('./lang/*.json', { eager: true, import: 'default' });
const sources = import.meta.glob<string>(['../**/*.svelte', '../**/*.ts', '!../**/*.spec.ts'], {
	eager: true,
	query: '?raw',
	import: 'default'
});

describe('i18n', () => {
	it('has a file for every language and no keys that English lacks', () => {
		expect(Object.keys(languageFiles).sort()).toEqual(
			Object.keys(LANGUAGES)
				.map((code) => `./lang/${code}.json`)
				.sort()
		);
		for (const [file, messages] of Object.entries(languageFiles)) {
			const extra = keysOf(messages).filter((key) => !englishKeys.has(key));
			expect(extra, file).toEqual([]);
		}
	});

	it('has every key the code asks for in English', () => {
		const used = Object.values(sources).flatMap((source) =>
			[...source.matchAll(/(?:\$_\(|labelKey: )'([a-zA-Z.]+)'/g)].map((match) => match[1] ?? '')
		);
		expect(used.length).toBeGreaterThan(0);
		expect(used.filter((key) => !englishKeys.has(key))).toEqual([]);
	});

	it('translates, interpolates and falls back to English', () => {
		locale.set('fr');
		expect(get(_)('actions.confirm')).toBe('Confirmer');
		expect(get(_)('title.season', { values: { season: 2 } })).toBe('Season 2');
		locale.set('en');
		expect(get(_)('actions.confirm')).toBe('Confirm');
	});
});
