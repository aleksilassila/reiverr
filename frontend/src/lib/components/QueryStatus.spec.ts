import { render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { press, settle, setupFocusTree } from '../selectable.spec-utils';
import QueryStatus from './QueryStatus.svelte';

setupFocusTree();

describe('QueryStatus', () => {
	it('shows a failure with a retry that the d-pad reaches', async () => {
		const refetch = vi.fn(() => Promise.resolve());
		const view = render(QueryStatus, {
			query: { isLoading: false, error: new Error('Network Error'), refetch },
			focusOnMount: true
		});
		await settle();

		expect(view.getByText('Network Error')).toBeTruthy();
		expect(document.activeElement?.textContent).toContain('Retry');
		press('Enter');
		expect(refetch).toHaveBeenCalledOnce();
	});

	it('shows a first load with nothing to focus', async () => {
		const view = render(QueryStatus, {
			query: { isLoading: true, error: null, refetch: () => Promise.resolve() },
			header: 'Trending'
		});
		await settle();

		expect(view.getByText('Trending')).toBeTruthy();
		expect(view.queryByText('Retry')).toBeNull();
	});

	it('shows nothing once the query has data', async () => {
		const view = render(QueryStatus, {
			query: { isLoading: false, error: null, refetch: () => Promise.resolve() },
			header: 'Trending'
		});
		await settle();

		expect(view.container.textContent?.trim()).toBe('');
	});
});
