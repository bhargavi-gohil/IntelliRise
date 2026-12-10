(() => {
    document.querySelectorAll('.nav-toggle').forEach((toggle) => {
        const nav = document.getElementById(toggle.getAttribute('aria-controls'));
        if (!nav) {
            return;
        }

        const closeMenu = () => {
            toggle.setAttribute('aria-expanded', 'false');
            nav.classList.remove('is-open');
        };

        toggle.addEventListener('click', () => {
            const expanded = toggle.getAttribute('aria-expanded') === 'true';
            toggle.setAttribute('aria-expanded', String(!expanded));
            nav.classList.toggle('is-open', !expanded);
        });

        nav.addEventListener('click', (event) => {
            if (event.target.closest('a')) {
                closeMenu();
            }
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                closeMenu();
            }
        });
    });

    const search = document.getElementById('course-search');
    const cards = Array.from(document.querySelectorAll('.course-card'));
    const emptyMessage = document.getElementById('empty-message');

    if (search && emptyMessage) {
        search.addEventListener('input', () => {
            const query = search.value.trim().toLowerCase();
            let visibleCount = 0;

            cards.forEach((card) => {
                const matches = card.textContent.toLowerCase().includes(query);
                card.hidden = !matches;
                if (matches) {
                    visibleCount += 1;
                }
            });

            emptyMessage.hidden = visibleCount > 0;
        });
    }

})();
