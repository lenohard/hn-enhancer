(() => {
    const presets = [2, 3, 4];
    const marker = 'data-hn-date-preset';
    const secondsPerDay = 24 * 60 * 60;

    function applyPreset(days) {
        const url = new URL(location.href);
        const params = url.searchParams;
        const queryKey = params.get('q') ? 'q' : 'query';
        const liveQuery = document.querySelector('input.SearchInput')?.value;
        // Algolia debounces its URL updates, so prefer the current search box text.
        if (liveQuery !== undefined && liveQuery !== (params.get(queryKey) ?? '')) {
            params.set('query', liveQuery);
            params.set('prefix', 'true');
            if (queryKey === 'q') {
                // q links from HN have different defaults from ordinary searches.
                if (!params.has('sort')) params.set('sort', 'byPopularity');
                if (!params.has('type')) params.set('type', 'story');
                params.delete('q');
            }
        }

        // Use the site's native custom range, expressed in Unix seconds.
        const end = Math.ceil(Date.now() / 1000);
        params.set('dateRange', 'custom');
        params.set('dateStart', String(end - days * secondsPerDay));
        params.set('dateEnd', String(end));
        params.delete('page');
        location.assign(url.href);
    }

    function syncDateMenu() {
        const menu = document.querySelector(
            '.SearchFilters_filters > .SearchFilters_filterContainer:nth-child(3) .Dropdown_list'
        );
        if (!menu) return;
        if (!menu.classList.contains('Dropdown_list--open')) {
            menu.querySelectorAll(`[${marker}]`).forEach((item) => item.remove());
            return;
        }
        if (menu.querySelector(`[${marker}]`)) return;

        const nativeItems = [...menu.children];
        const week = nativeItems.find((item) => item.textContent.trim() === 'Past Week');
        if (!week || !nativeItems.some((item) => item.textContent.trim() === 'Last 24h')) return;

        const items = document.createDocumentFragment();
        for (const days of presets) {
            const item = document.createElement('li');
            item.setAttribute(marker, '');
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = `Last ${days} days`;
            button.addEventListener('click', () => applyPreset(days));
            item.append(button);
            items.append(item);
        }
        menu.insertBefore(items, week);
    }

    // The site only renders its menu items while the dropdown is open.
    const root = document.getElementById('root');
    if (!root) return;
    new MutationObserver(syncDateMenu).observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
    });
    syncDateMenu();
})();
