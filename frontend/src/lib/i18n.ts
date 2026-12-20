import { addMessages, init } from 'svelte-i18n';
import de from './lang/de.json';
import en from './lang/en.json';
import es from './lang/es.json';
import fr from './lang/fr.json';
import it from './lang/it.json';

/** The languages of the interface by their ISO 639-1 code, which TMDB also takes, named in themselves */
export const LANGUAGES: Record<string, string> = {
	en: 'English',
	de: 'Deutsch',
	es: 'Español',
	fr: 'Français',
	it: 'Italiano'
};

addMessages('en', en);
addMessages('de', de);
addMessages('es', es);
addMessages('fr', fr);
addMessages('it', it);

// English until the user is loaded; a key missing from a language is shown in English
init({ initialLocale: 'en', fallbackLocale: 'en' });

export { _, locale } from 'svelte-i18n';
