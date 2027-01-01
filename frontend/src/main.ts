// import { generateApi } from 'swagger-typescript-api';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { PLATFORM_WEB } from '$lib/constants';

// if (import.meta.env.MODE === 'development') {
// 	console.log('Generating API');
// 	generateApi({
// 		name: 'reiverr.openapi.ts',
// 		url: 'https://api.jellyfin.org/openapi/jellyfin-openapi-stable.json',
// 		output:
// 			require.main.path
// 		// generateClient: true,
// 		// generateRouteTypes: false,
// 		// sortTypes: true,
// 		httpClientType: 'axios'
// 	});
// }

const app = mount(App, { target: document.getElementById('app')! });

// Web only: the TV packages run from a local origin (file:// on Tizen, a WebView on Android)
// From the root of the app only, where './' is the folder the app is served from and not a route
if (
	PLATFORM_WEB &&
	import.meta.env.PROD &&
	'serviceWorker' in navigator &&
	window.location.pathname.endsWith('/')
) {
	navigator.serviceWorker.register('./sw.js').catch((e) => console.error('Service worker', e));
}

export default app;
