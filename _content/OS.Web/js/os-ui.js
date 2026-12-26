(function () {
    if (globalThis.__osUi)
        return;

    globalThis.__osUi = true;

    var YEAR = 31536000;
    var NAME = /^[\w.-]{1,64}$/;
    var dark = matchMedia('(prefers-color-scheme: dark)');
    var script = document.currentScript;
    var base = script && script.src ? script.src.slice(0, script.src.lastIndexOf('/') + 1) : '';
    var quiet = { invokeMethodAsync: function () { return Promise.resolve(); } };

    function shellOf(node) {
        return node.closest('[data-os-shell]');
    }

    function all(shell, selector) {
        return shell.querySelectorAll(selector);
    }

    function remember(key, value) {
        if (!key || !NAME.test(key))
            return;

        var cookie = key + '=' + value + '; path=/; max-age=' + YEAR + '; samesite=lax';

        if (location.protocol === 'https:')
            cookie += '; secure';

        document.cookie = cookie;
    }

    // Sends a choice that follows the user to the server.
    function sendPrefs(fields) {
        var meta = document.querySelector('meta[name="os-prefs"]');

        if (!meta)
            return;

        return fetch(meta.getAttribute('content'), {
            method: 'POST',
            body: new URLSearchParams(fields),
            credentials: 'same-origin',
            headers: { RequestVerificationToken: meta.getAttribute('data-token') || '', 'X-Requested-With': 'os' }
        }).catch(function () {
        });
    }

    function setRail(shell, open) {
        shell.dataset.rail = open ? 'open' : 'closed';

        var label = open ? shell.dataset.closeLabel : shell.dataset.openLabel;

        all(shell, '[data-os-rail-toggle]').forEach(function (button) {
            button.setAttribute('aria-expanded', open ? 'true' : 'false');

            if (label)
                button.setAttribute('aria-label', label);
        });

        document.querySelectorAll('[data-os-rail-switch]').forEach(function (item) {
            item.setAttribute('aria-checked', open ? 'true' : 'false');
        });

        remember(shell.dataset.key, open ? 'open' : 'closed');
        sendPrefs({ rail: open ? 'open' : 'closed' });
    }

    // Signs the user out after a time without mouse or keyboard use; the minutes are the "os-idle" cookie, 0 or none is off.
    var idleTimer = 0;

    function idleMinutes() {
        var match = document.cookie.match(/(?:^|; )os-idle=(\d+)/);

        return match ? Number(match[1]) : 0;
    }

    function syncIdle() {
        var minutes = idleMinutes();

        document.querySelectorAll('[data-os-idle-set]').forEach(function (button) {
            button.setAttribute('aria-pressed', Number(button.dataset.osIdleSet) === minutes ? 'true' : 'false');
        });
    }

    function armIdle() {
        clearTimeout(idleTimer);

        var minutes = idleMinutes();
        var form = document.querySelector('form[action$="/Logout"]');

        if (!minutes || !form)
            return;

        idleTimer = setTimeout(function () {
            form.submit();
        }, minutes * 60000);
    }

    ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'].forEach(function (name) {
        window.addEventListener(name, armIdle, { passive: true, capture: true });
    });

    function setDrawer(shell, open, focus) {
        var wasOpen = shell.dataset.drawer === 'open';

        if (wasOpen === open)
            return;

        shell.dataset.drawer = open ? 'open' : 'closed';

        var label = open ? shell.dataset.closeLabel : shell.dataset.openLabel;
        var toggles = all(shell, '[data-os-drawer-toggle]');

        toggles.forEach(function (button) {
            button.setAttribute('aria-expanded', open ? 'true' : 'false');

            if (label && button.classList.contains('os-shell-menu'))
                button.setAttribute('aria-label', label);
        });

        if (!focus)
            return;

        if (open) {
            var rail = shell.querySelector('.os-shell-rail');

            if (rail)
                rail.focus();
        } else {
            var more = shell.querySelector('.os-shell-tab-more');
            var menu = shell.querySelector('.os-shell-menu-drawer');
            var target = more && more.offsetParent !== null ? more : menu;

            if (target)
                target.focus();
        }
    }

    var themeSave = Promise.resolve();

    function modeOf(button) {
        var account = document.documentElement.dataset.osAccountTheme;
        if (account)
            return account;

        var prefix = button.dataset.key + '=';
        var cookie = document.cookie.split(';').map(function (part) { return part.trim(); })
            .find(function (part) { return part.startsWith(prefix); });
        var value = cookie ? cookie.slice(prefix.length) : 'system';

        return value === 'dark' || value === 'light' ? value : 'system';
    }

    function isDark(button) {
        return document.documentElement.getAttribute(button.dataset.attr) === button.dataset.dark;
    }

    function apply(button, mode) {
        var useDark = mode === 'dark' || (mode === 'system' && dark.matches);
        var root = document.documentElement;

        root.setAttribute(button.dataset.attr, useDark ? button.dataset.dark : button.dataset.light);
        root.style.colorScheme = useDark ? 'dark' : 'light';
    }

    function nextOf(button, mode) {
        if (button.dataset.system === 'on')
            return mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';

        return isDark(button) ? 'light' : 'dark';
    }

    function labelOf(button, mode) {
        return button.dataset[mode + 'Label'] || '';
    }

    function sync(button) {
        var mode = modeOf(button);
        var next = nextOf(button, mode);
        var label = labelOf(button, next);

        button.dataset.mode = mode;
        button.dataset.dest = button.dataset.system === 'on' ? mode : next;

        if (label) {
            button.setAttribute('aria-label', label);
            button.setAttribute('title', label);
        }
    }

    function syncAll() {
        document.querySelectorAll('[data-os-theme-toggle]').forEach(sync);
        document.querySelectorAll('[data-os-theme-set]').forEach(function (button) {
            button.setAttribute('aria-pressed', modeOf(button) === button.dataset.osThemeSet ? 'true' : 'false');
        });
    }

    function chooseTheme(button, mode) {
        themeSave = themeSave.then(async function () {
            var choice = mode || nextOf(button, modeOf(button));
            var request = sendPrefs({ theme: choice });
            var root = document.documentElement;
            if (request) {
                var response = await request;
                if (!response || !response.ok)
                    return;
                if (root.dataset.osAccountTheme)
                    root.dataset.osAccountTheme = choice;
            } else {
                if (root.dataset.osAccountTheme)
                    return;

                remember(button.dataset.key, choice);
            }

            apply(button, modeOf(button));
            syncAll();
        });
    }

    function pickTab(tab) {
        var list = tab.closest('.os-tablist');

        if (!list)
            return;

        list.querySelectorAll('[role="tab"]').forEach(function (item) {
            var on = item === tab;
            var panel = item.getAttribute('aria-controls');

            item.setAttribute('aria-selected', on ? 'true' : 'false');
            item.setAttribute('tabindex', on ? '0' : '-1');

            if (panel) {
                var node = document.getElementById(panel);

                if (node)
                    node.hidden = !on;
            }
        });
    }

    function syncTabs() {
        document.querySelectorAll('[data-os-tabs]').forEach(function (list) {
            var tab = list.querySelector('[data-os-tab][aria-selected="true"]');

            if (tab)
                pickTab(tab);
        });
    }

    function setAccordion(item, open) {
        var body = item.querySelector('.os-acc-body');
        var button = item.querySelector('[data-os-acc-toggle]');

        if (open)
            item.dataset.open = 'true';
        else
            delete item.dataset.open;

        if (body) {
            if (open)
                body.dataset.open = 'true';
            else
                delete body.dataset.open;

            body.inert = !open;
        }

        if (button)
            button.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    function toggleAccordion(button) {
        var item = button.closest('.os-acc-item');
        var host = button.closest('[data-os-acc]');

        if (!item || !host)
            return;

        var open = item.dataset.open !== 'true';

        if (open && host.dataset.multiple !== 'true') {
            host.querySelectorAll('.os-acc-item').forEach(function (other) {
                if (other !== item && other.closest('[data-os-acc]') === host)
                    setAccordion(other, false);
            });
        }

        setAccordion(item, open);
    }

    function toggleTree(button) {
        var item = button.closest('.os-tree-item');
        var kids = item ? item.querySelector(':scope > .os-tree-kids') : null;

        if (!item || !kids)
            return;

        var open = kids.hidden;
        var label = open ? button.dataset.shutLabel : button.dataset.openLabel;

        kids.hidden = !open;
        item.setAttribute('aria-expanded', open ? 'true' : 'false');

        if (open)
            button.dataset.open = 'true';
        else
            delete button.dataset.open;

        if (label) {
            button.setAttribute('aria-label', label);
            button.setAttribute('title', label);
        }
    }

    function selectOption(option) {
        var host = option.closest('[data-os-dropdown]');

        if (!host)
            return;

        var input = host.querySelector('[data-os-dropdown-input]');
        var value = host.querySelector('[data-os-dropdown-value]');
        var panel = option.closest('[popover]');
        var trigger = host.querySelector('.os-dropdown-trigger');
        var text = option.querySelector('.os-dropdown-option-text');

        if (input) {
            input.value = option.dataset.value || '';
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (value) {
            value.textContent = text ? text.textContent.trim() : '';
            delete value.dataset.empty;
        }

        host.querySelectorAll('[data-os-dropdown-option]').forEach(function (item) {
            item.setAttribute('aria-selected', item === option ? 'true' : 'false');
        });

        if (panel && panel.matches(':popover-open'))
            panel.hidePopover();

        if (trigger)
            trigger.focus();
    }

    function lazy(name, ready) {
        if (!base)
            return;

        import(base + name).then(ready).catch(function () {
        });
    }

    // Shows a toast from a script: osToast("Saved", "good"). It looks like one that came with the page.
    window.osToast = function (message, tone, title) {
        var host = document.querySelector('[data-os-toasts]');

        if (!host || !message)
            return;

        var lists = host.querySelectorAll('.os-toast-list');
        var list = lists[tone === 'bad' && lists[1] ? 1 : 0];
        var use = document.querySelector('svg.os-icon use');
        var sprite = ((use && use.getAttribute('href')) || '').split('#')[0];
        var names = { good: 'check-circle', warn: 'alert', bad: 'alert-circle' };
        var label = host.getAttribute('data-os-dismiss') || '';
        var svgNs = 'http://www.w3.org/2000/svg';

        function icon(name) {
            var holder = document.createElement('span');

            if (!sprite)
                return holder;

            var svg = document.createElementNS(svgNs, 'svg');
            var link = document.createElementNS(svgNs, 'use');

            svg.setAttribute('class', 'os-icon');
            svg.setAttribute('width', '16');
            svg.setAttribute('height', '16');
            svg.setAttribute('aria-hidden', 'true');
            svg.setAttribute('focusable', 'false');
            link.setAttribute('href', sprite + '#os-' + name);
            svg.appendChild(link);
            holder.appendChild(svg);

            return holder;
        }

        var item = document.createElement('li');
        var mark = document.createElement('span');
        var text = document.createElement('span');

        item.className = 'os-toast';
        item.dataset.tone = tone || 'neutral';

        if (tone !== 'bad' && tone !== 'warn')
            item.dataset.duration = '4000';

        mark.className = 'os-toast-icon';
        mark.setAttribute('aria-hidden', 'true');
        mark.appendChild(icon(names[tone] || 'info').firstChild || document.createTextNode(''));
        text.className = 'os-toast-text';

        if (title) {
            var heading = document.createElement('strong');

            heading.className = 'os-toast-title';
            heading.textContent = title;
            text.appendChild(heading);
        }

        text.appendChild(document.createTextNode(message));
        item.appendChild(mark);
        item.appendChild(text);

        if (label) {
            var close = document.createElement('button');

            close.type = 'button';
            close.className = 'os-icon-btn';
            close.setAttribute('data-os-toast-close', '');
            close.setAttribute('aria-label', label);
            close.title = label;
            close.appendChild(icon('close').firstChild || document.createTextNode(''));
            item.appendChild(close);
        }

        list.appendChild(item);
        startToasts();
    };

    // A toast leaves with a short animation (at once for a user who asked for less movement).
    function dismissToast(toast) {
        if (!toast || toast.dataset.closing)
            return;

        clearTimeout(toast._timer);

        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
            toast.remove();

            return;
        }

        toast.dataset.closing = 'true';
        setTimeout(function () { toast.remove(); }, 200);
    }

    // With data-os-contain="<selector>" the toasts keep to the bottom corner at the start side of that area: the distance from the bottom and from the start side of the window to the area, plus the gap.
    function placeToasts() {
        var host = document.querySelector('[data-os-toasts][data-os-contain]');
        var area = host ? document.querySelector(host.getAttribute('data-os-contain')) : null;

        if (!host || !area)
            return;

        var box = area.getBoundingClientRect();
        var rtl = getComputedStyle(document.documentElement).direction === 'rtl';

        host.style.setProperty('--os-toast-bottom', Math.max(0, innerHeight - box.bottom) + 12 + 'px');
        host.style.setProperty('--os-toast-start', Math.max(0, rtl ? innerWidth - box.right : box.left) + 12 + 'px');
    }

    window.addEventListener('resize', placeToasts);
    placeToasts();

    if (window.ResizeObserver) {
        var observed = document.querySelector('[data-os-toasts][data-os-contain]');
        var watched = observed ? document.querySelector(observed.getAttribute('data-os-contain')) : null;

        if (watched)
            new ResizeObserver(placeToasts).observe(watched);
    }

    // Escape on a toast that has the focus closes it.
    document.addEventListener('keydown', function (event) {
        var toast = event.key === 'Escape' && event.target.closest ? event.target.closest('.os-toast') : null;

        if (toast)
            dismissToast(toast);
    });

    // A toast with a duration shows a bar that runs out, closes itself when it does, and waits while the pointer or the keyboard is on it.
    function startToasts() {
        placeToasts();

        document.querySelectorAll('.os-toast[data-duration]').forEach(function (toast) {
            var span = Number(toast.dataset.duration);

            if (!(span > 0) || toast.dataset.started)
                return;

            var left = span;
            var from = 0;

            toast.dataset.started = 'true';
            toast.style.setProperty('--os-toast-time', span + 'ms');
            toast.insertAdjacentHTML('beforeend', '<span class="os-toast-bar" aria-hidden="true"><span></span></span>');

            function run() {
                from = performance.now();
                toast._timer = setTimeout(function () { dismissToast(toast); }, left);
                toast.removeAttribute('data-paused');
            }

            function hold() {
                if (toast.hasAttribute('data-paused'))
                    return;

                clearTimeout(toast._timer);
                left = Math.max(300, left - (performance.now() - from));
                toast.setAttribute('data-paused', 'true');
            }

            toast.addEventListener('mouseenter', hold);
            toast.addEventListener('focusin', hold);
            toast.addEventListener('mouseleave', function () { if (!toast.matches(':focus-within')) run(); });
            toast.addEventListener('focusout', function () { if (!toast.matches(':hover')) run(); });
            run();
        });
    }

    // A dialog opens in the middle of the page, or, with data-os-contain="<selector>", inside that area (a panel in the content, not over the title bar and the menu) with a blurred veil
    // over the rest of it. Either way only Escape or a close button closes it; a click outside shakes it, so the user sees that it waits for an answer.
    var openContained = [];

    // The shake is its own animation on the dialog, so it does not stop the one that opened it (and does not start that one again when it ends).
    function nudge(dialog) {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches || !dialog.animate)
            return;

        dialog.animate(
            [{ translate: '0 0' }, { translate: '-7px 0' }, { translate: '6px 0' }, { translate: '-4px 0' }, { translate: '3px 0' }, { translate: '0 0' }],
            { duration: 420, easing: 'cubic-bezier(0.36, 0.07, 0.19, 0.97)' });
    }

    // A contained dialog leaves with a short animation before it closes; a user who asked for less movement gets it at once.
    function closeDialog(dialog) {
        if (!dialog || !dialog.open || dialog.dataset.closing)
            return;

        if (!dialog.dispatchEvent(new Event('os-dialog-close-request', { cancelable: true })))
            return;

        if (!dialog.dataset.contained || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            dialog.close();

            return;
        }

        dialog.dataset.closing = 'true';

        if (dialog._scrim)
            dialog._scrim.dataset.closing = 'true';

        setTimeout(function () {
            delete dialog.dataset.closing;
            dialog.close();
        }, 260);
    }

    // A button that opens a dialog can carry what the dialog shows: data-fill-name="Sales" fills the element that has data-fill="name" (an input gets its value, anything else its text),
    // and data-fill-row copies the first cell of the row the button is in (a picture or an avatar) into the element with data-fill="visual".
    function fillDialog(dialog, opener) {
        if (!dialog)
            return;

        Array.prototype.forEach.call(opener.attributes, function (attribute) {
            if (attribute.name.indexOf('data-fill-') !== 0 || attribute.name === 'data-fill-row')
                return;

            dialog.querySelectorAll('[data-fill="' + attribute.name.slice(10) + '"]').forEach(function (node) {
                if ('value' in node)
                    node.value = attribute.value;
                else
                    node.textContent = attribute.value;
            });
        });

        if (opener.hasAttribute('data-fill-row')) {
            var row = opener.closest('tr');
            var cell = row && row.cells[0];

            dialog.querySelectorAll('[data-fill="visual"]').forEach(function (node) {
                node.replaceChildren.apply(node, cell ? Array.prototype.map.call(cell.childNodes, function (child) { return child.cloneNode(true); }) : []);
            });
        }
    }

    function openDialog(dialog) {
        if (!dialog || dialog.open)
            return;

        var holder = dialog.dataset.osContain ? document.querySelector(dialog.dataset.osContain) : null;

        if (!holder || !dialog.show) {
            if (dialog.showModal)
                dialog.showModal();

            return;
        }

        // A dialog inside another one (a picture dialog in a side panel) would be placed against the panel, so it moves into the area while it is open and goes back when it closes.
        if (dialog.parentNode.closest && dialog.parentNode.closest('dialog')) {
            dialog._home = { parent: dialog.parentNode, next: dialog.nextSibling };
            holder.appendChild(dialog);
        }

        var scrim = document.createElement('div');

        scrim.className = 'os-scrim';
        dialog.parentNode.insertBefore(scrim, dialog);
        dialog._scrim = scrim;
        dialog.dataset.contained = 'true';

        function place() {
            var box = holder.getBoundingClientRect();

            dialog.style.setProperty('--os-box-top', box.top + 'px');
            dialog.style.setProperty('--os-box-left', box.left + 'px');
            dialog.style.setProperty('--os-box-right', (innerWidth - box.right) + 'px');
            dialog.style.setProperty('--os-box-bottom', (innerHeight - box.bottom) + 'px');
            scrim.style.top = box.top + 'px';
            scrim.style.left = box.left + 'px';
            scrim.style.width = box.width + 'px';
            scrim.style.height = box.height + 'px';
        }

        place();
        window.addEventListener('resize', place);
        scrim.addEventListener('click', function () { nudge(dialog); });
        dialog.addEventListener('close', function () {
            window.removeEventListener('resize', place);
            scrim.remove();
            delete dialog.dataset.contained;
            openContained = openContained.filter(function (item) { return item !== dialog; });

            if (dialog._home) {
                var home = dialog._home;

                dialog._home = null;
                home.parent.insertBefore(dialog, home.next && home.next.parentNode === home.parent ? home.next : null);
            }

            if (dialog.dataset.osReturn)
                history.replaceState(null, '', dialog.dataset.osReturn);
        }, { once: true });

        dialog.show();
        openContained.push(dialog);

        if (dialog.dataset.invalid)
            setTimeout(function () { nudge(dialog); }, 400);

        var first = dialog.querySelector('input:not([type=hidden]), select, textarea');

        if (first)
            first.focus();
    }

    document.addEventListener('keydown', function (event) {
        openContained = openContained.filter(function (item) { return item.isConnected; });

        if (event.key === 'Escape' && openContained.length > 0) {
            event.preventDefault();
            closeDialog(openContained[openContained.length - 1]);
        }
    });

    // The backdrop of a modal dialog is part of the dialog for a click: a click on it is a click on the dialog itself.
    document.addEventListener('click', function (event) {
        var dialog = event.target;

        if (dialog instanceof HTMLDialogElement && dialog.matches('[data-os-dialog]') && dialog.open && !dialog.dataset.contained)
            nudge(dialog);
    });

    // A form with data-os-busy shows its submit buttons as working once it is sent, so a slow answer does not look like a dead button.
    document.addEventListener('submit', function (event) {
        var form = event.target;

        if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-os-busy'))
            return;

        form.querySelectorAll('[type="submit"], [data-os-hold]').forEach(function (button) {
            button.dataset.busy = 'true';
            button.setAttribute('aria-busy', 'true');
        });
    });

    // A button with data-os-hold="<ms>" fills while it is held and sends its form when it is full; letting go early empties it again.
    function holdStart(button) {
        if (button._hold || button.dataset.busy)
            return;

        var ms = Number(button.dataset.osHold) || 1000;
        var from = performance.now();

        button.dataset.holding = 'true';

        function tick(now) {
            var part = Math.min(1, (now - from) / ms);

            button.style.setProperty('--hold', part);

            if (part >= 1) {
                button._hold = 0;
                button.dataset.holding = 'done';

                var form = button.form || button.closest('form');

                if (form)
                    form.requestSubmit();

                return;
            }

            button._hold = requestAnimationFrame(tick);
        }

        button._hold = requestAnimationFrame(tick);
    }

    function holdStop(button) {
        if (!button || button.dataset.holding === 'done')
            return;

        cancelAnimationFrame(button._hold);
        button._hold = 0;
        button.dataset.holding = '';
        button.style.setProperty('--hold', 0);
    }

    document.addEventListener('pointerdown', function (event) {
        var button = event.target.closest && event.target.closest('[data-os-hold]');

        if (button)
            holdStart(button);
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (name) {
        document.addEventListener(name, function (event) {
            var button = event.target.closest && event.target.closest('[data-os-hold]');

            if (button)
                holdStop(button);
        }, true);
    });

    document.addEventListener('keydown', function (event) {
        var button = event.target.closest && event.target.closest('[data-os-hold]');

        if (button && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();

            if (!event.repeat)
                holdStart(button);
        }
    });

    document.addEventListener('keyup', function (event) {
        var button = event.target.closest && event.target.closest('[data-os-hold]');

        if (button && (event.key === 'Enter' || event.key === ' '))
            holdStop(button);
    });

    function startOptional() {
        document.querySelectorAll('dialog[data-os-open="true"]').forEach(openDialog);

        if (document.querySelector('.os-menu-panel'))
            lazy('os-menu.js', function (module) { module.menuWire(); });

        if (document.querySelector('[data-os-tip]'))
            lazy('os-tip.js', function (module) { module.tipWire(); });

        if (document.querySelector('[data-os-grid-search], [data-os-grid-key], [data-os-grid-popover]'))
            lazy('os-grid.js', function (module) { module.gridWire(document, sendPrefs); });

        var dropdowns = document.querySelectorAll('[data-os-dropdown]');

        if (dropdowns.length > 0) {
            lazy('os-dropdown.js', function (module) {
                dropdowns.forEach(function (host) {
                    var panel = host.querySelector('.os-dropdown-panel');
                    var trigger = host.querySelector('.os-dropdown-trigger');

                    if (panel)
                        module.dropdownWire(panel, trigger, quiet);
                });
            });
        }

        if (document.querySelector('[data-chart-tip]'))
            lazy('os-chart.js', function (module) { module.chartWire(); });

        if (document.querySelector('[data-os-job]')) {
            lazy('os-job.js', function (module) {
                document.querySelectorAll('[data-os-job]').forEach(module.jobWire);
            });
        }

        startToasts();
    }

    document.addEventListener('click', function (event) {
        var target = event.target;

        if (!(target instanceof Element))
            return;

        var option = target.closest('[data-os-dropdown-option]');

        if (option) {
            if (!option.disabled)
                selectOption(option);

            return;
        }

        var opener = target.closest('[data-os-dialog-open]');

        if (opener) {
            var wanted = document.getElementById(opener.dataset.osDialogOpen);

            fillDialog(wanted, opener);
            openDialog(wanted);

            return;
        }

        var closer = target.closest('[data-os-dialog-close]');

        if (closer) {
            var owner = closer.closest('dialog');

            if (closer.tagName === 'A')
                event.preventDefault();

            if (owner && owner.open)
                closeDialog(owner);

            return;
        }

        var toast = target.closest('[data-os-toast-close]');

        if (toast) {
            var item = toast.closest('.os-toast');

            if (item)
                dismissToast(item);

            return;
        }

        var tab = target.closest('[data-os-tab]');

        if (tab) {
            pickTab(tab);

            return;
        }

        var acc = target.closest('[data-os-acc-toggle]');

        if (acc) {
            toggleAccordion(acc);

            return;
        }

        var tree = target.closest('[data-os-tree-toggle]');

        if (tree) {
            toggleTree(tree);

            return;
        }

        var idle = target.closest('[data-os-idle-set]');

        if (idle) {
            remember('os-idle', idle.dataset.osIdleSet);
            sendPrefs({ idle: idle.dataset.osIdleSet });
            syncIdle();
            armIdle();

            return;
        }

        var rail = target.closest('[data-os-rail-toggle], [data-os-rail-switch]');

        if (rail) {
            var shell = shellOf(rail);

            if (shell)
                setRail(shell, shell.dataset.rail !== 'open');

            return;
        }

        var drawer = target.closest('[data-os-drawer-toggle]');

        if (drawer) {
            var owner = shellOf(drawer);

            if (owner)
                setDrawer(owner, owner.dataset.drawer !== 'open', true);

            return;
        }

        var veil = target.closest('[data-os-drawer-close]');

        if (veil) {
            var host = shellOf(veil);

            if (host)
                setDrawer(host, false, true);

            return;
        }

        // A button that copies a text; for a moment its label says it is done.
        var copy = target.closest('[data-os-copy]');

        if (copy) {
            import('./os-clipboard.js').then(function (module) {
                return module.copyText(copy.getAttribute('data-os-copy'));
            }).then(function (done) {
                if (!done)
                    return;

                var label = copy.querySelector('[data-done-text]');

                copy.setAttribute('data-copied', 'true');

                if (label)
                    label.textContent = label.getAttribute('data-done-text');

                setTimeout(function () {
                    copy.removeAttribute('data-copied');

                    if (label)
                        label.textContent = label.getAttribute('data-text');
                }, 1800);
            });

            return;
        }

        // A button inside one popover that opens another one: the first closes, so the two do not stack.
        var next = target.closest('[data-os-popover]');

        if (next) {
            var from = next.closest('[popover]');
            var panel = document.getElementById(next.getAttribute('data-os-popover'));

            if (from)
                from.hidePopover();

            if (panel)
                panel.showPopover();

            return;
        }

        var picked = target.closest('[data-os-theme-set]');

        if (picked) {
            chooseTheme(picked, picked.dataset.osThemeSet);

            return;
        }

        var theme = target.closest('[data-os-theme-toggle]');

        if (theme) {
            chooseTheme(theme);

            return;
        }

        var reveal = target.closest('[data-os-reveal]');

        if (reveal)
            toggleReveal(reveal);
    });

    function toggleReveal(button) {
        var input = document.getElementById(button.getAttribute('data-target'));

        if (!(input instanceof HTMLInputElement))
            return;

        var shown = button.getAttribute('aria-pressed') !== 'true';
        var label = button.getAttribute(shown ? 'data-conceal-label' : 'data-reveal-label');
        var tip = button.closest('.os-tip');

        input.type = shown ? 'text' : 'password';
        button.setAttribute('aria-pressed', shown ? 'true' : 'false');
        button.setAttribute('aria-label', label);

        if (tip)
            tip.setAttribute('data-os-tip', label);

        input.focus();
    }

    // A form with data-os-gate keeps its submit buttons disabled while a required field is empty.
    function syncGate(form) {
        var blocked = Array.prototype.some.call(form.querySelectorAll('input[required], select[required], textarea[required]'), function (field) {
            return !String(field.value).trim();
        });

        form.querySelectorAll('[type="submit"]').forEach(function (button) {
            button.disabled = blocked;
        });
    }

    // The show-password button appears only while the field has text.
    function syncReveal(button) {
        var input = document.getElementById(button.getAttribute('data-target'));
        var tip = button.closest('.os-tip');

        if (input instanceof HTMLInputElement && tip)
            tip.style.display = input.value ? '' : 'none';
    }

    function syncForms() {
        document.querySelectorAll('form[data-os-gate]').forEach(syncGate);
        document.querySelectorAll('[data-os-reveal]').forEach(syncReveal);
    }

    document.addEventListener('input', function (event) {
        var field = event.target;

        if (!(field instanceof HTMLInputElement))
            return;

        if (field.form && field.form.hasAttribute('data-os-gate'))
            syncGate(field.form);

        if (field.id)
            document.querySelectorAll('[data-os-reveal][data-target="' + field.id + '"]').forEach(syncReveal);
    });

    // The network state of the status bar: online or offline, from the browser.
    function syncOnline() {
        document.querySelectorAll('[data-os-online]').forEach(function (node) {
            var online = navigator.onLine;
            var text = node.querySelector('[data-os-online-text]');

            node.setAttribute('data-state', online ? 'online' : 'offline');

            if (text)
                text.textContent = node.getAttribute(online ? 'data-online-label' : 'data-offline-label') || text.textContent;
        });
    }

    // The clock of the status bar: year/month/day and hour:minute in the calendar of data-locale.
    function tickClock() {
        document.querySelectorAll('[data-os-clock]').forEach(function (node) {
            var format = new Intl.DateTimeFormat(node.getAttribute('data-locale') || undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            var parts = {};

            format.formatToParts(new Date()).forEach(function (part) {
                parts[part.type] = part.value;
            });

            node.textContent = parts.year + '/' + parts.month + '/' + parts.day + '  ' + parts.hour + ':' + parts.minute;
        });
    }

    // A feed: rows of {title, subtitle, href} drawn into a list. Only addresses of the same site are linked.
    function drawFeed(list, rows) {
        list.textContent = '';

        rows.forEach(function (row) {
            if (typeof row.href !== 'string' || row.href.charAt(0) !== '/' || row.href.charAt(1) === '/')
                return;

            var item = document.createElement('li');
            var link = document.createElement('a');
            var title = document.createElement('strong');
            var note = document.createElement('small');

            link.className = 'os-feed-row';
            link.href = row.href;
            title.textContent = row.title || '';
            note.textContent = row.subtitle || '';
            link.appendChild(title);
            link.appendChild(note);
            item.appendChild(link);
            list.appendChild(item);
        });
    }

    function readFeed(url) {
        return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
            .then(function (response) {
                return response.ok ? response.json() : { items: [] };
            })
            .catch(function () {
                return { items: [] };
            });
    }

    // The search panel: data-os-search holds the address; the rows follow the text of its input.
    function runSearch(panel) {
        var input = panel.querySelector('[data-os-search-input]');
        var list = panel.querySelector('[data-os-search-results]');
        var empty = panel.querySelector('[data-os-search-empty]');

        readFeed(panel.getAttribute('data-os-search') + '?term=' + encodeURIComponent(input.value)).then(function (data) {
            var rows = data.items || [];

            drawFeed(list, rows);

            if (empty)
                empty.hidden = rows.length > 0;
        });
    }

    var searchTimer = 0;

    document.addEventListener('input', function (event) {
        var panel = event.target instanceof Element ? event.target.closest('[data-os-search]') : null;

        if (panel && event.target.matches('[data-os-search-input]')) {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () {
                runSearch(panel);
            }, 200);
        }
    });

    // The bell: data-os-notices holds the address; the count goes to the badge, the rows to the list of the panel it opens.
    function loadNotices() {
        document.querySelectorAll('[data-os-notices]').forEach(function (button) {
            var panel = document.getElementById(button.getAttribute('popovertarget'));

            readFeed(button.getAttribute('data-os-notices')).then(function (data) {
                var rows = data.items || [];
                var badge = button.querySelector('[data-os-notice-count]');
                var list = panel && panel.querySelector('[data-os-notices-list]');
                var empty = panel && panel.querySelector('[data-os-notices-empty]');

                if (badge) {
                    badge.hidden = !data.count;
                    badge.textContent = data.count > 99 ? '99+' : String(data.count || 0);
                }

                if (list)
                    drawFeed(list, rows);

                if (empty)
                    empty.hidden = rows.length > 0;
            });
        });
    }

    document.addEventListener('toggle', function (event) {
        var panel = event.target;

        if (!(panel instanceof Element) || event.newState !== 'open')
            return;

        if (panel.hasAttribute('data-os-search')) {
            var input = panel.querySelector('[data-os-search-input]');

            if (input)
                input.focus();

            runSearch(panel);
        } else if (panel.hasAttribute('data-os-notices-panel')) {
            loadNotices();
        }
    }, true);

    loadNotices();
    setInterval(loadNotices, 60000);

    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    syncOnline();
    tickClock();
    setInterval(tickClock, 15000);

    // Counts a number from zero to its value once, keeping its digits (Latin, Persian or Arabic) and its separator.
    function countUp(node) {
        if (node.dataset.counted || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
            return;

        node.dataset.counted = 'true';

        var text = node.textContent;
        var digits = text.match(/[0-9\u06F0-\u06F9\u0660-\u0669]/g);

        if (!digits)
            return;

        var zero = /[\u06F0-\u06F9]/.test(text) ? 0x06F0 : /[\u0660-\u0669]/.test(text) ? 0x0660 : 48;
        var value = Number(digits.map(function (d) {
            var code = d.charCodeAt(0);

            return code >= 0x06F0 ? code - 0x06F0 : code >= 0x0660 ? code - 0x0660 : code - 48;
        }).join(''));
        var separator = (text.match(/[^0-9\u06F0-\u06F9\u0660-\u0669\s]/) || [''])[0];
        var prefix = text.slice(0, text.search(/[0-9\u06F0-\u06F9\u0660-\u0669]/));
        var suffix = text.slice(text.search(/[0-9\u06F0-\u06F9\u0660-\u0669][^0-9\u06F0-\u06F9\u0660-\u0669,\u066C.\u066B]*$/) + 1);

        if (!isFinite(value) || value < 1 || /[^0-9\u06F0-\u06F9\u0660-\u0669,\u066C\s]/.test(text.replace(prefix, '').replace(suffix, '')))
            return;

        var start = performance.now();
        var span = 900;

        function show(now) {
            var t = Math.min(1, (now - start) / span);
            var current = Math.round(value * (1 - Math.pow(1 - t, 3)));
            var raw = String(current);
            var grouped = separator ? raw.replace(/\B(?=(\d{3})+(?!\d))/g, separator) : raw;

            node.textContent = prefix + grouped.replace(/[0-9]/g, function (d) {
                return String.fromCharCode(zero + Number(d));
            }) + (t < 1 ? '' : suffix);

            if (t < 1)
                requestAnimationFrame(show);
        }

        requestAnimationFrame(show);
    }

    function syncPage() {
        document.querySelectorAll('[data-os-count]').forEach(countUp);
        syncAll();
        syncForms();
        syncIdle();
        armIdle();

        document.querySelectorAll('[data-os-rail-switch]').forEach(function (item) {
            var shell = document.querySelector('[data-os-shell]');

            if (shell)
                item.setAttribute('aria-checked', shell.dataset.rail === 'open' ? 'true' : 'false');
        });
    }

    window.addEventListener('pageshow', syncPage);
    syncPage();

    // A browser may fill saved values a moment after the page loads, without an input event.
    setTimeout(syncPage, 400);

    document.addEventListener('keydown', function (event) {
        if (!(event.target instanceof Element))
            return;

        var current = event.target.closest('[data-os-tab]');
        var list = current ? current.closest('.os-tablist') : null;

        if (list) {
            var tabs = Array.prototype.filter.call(list.querySelectorAll('[data-os-tab]'), function (item) {
                return !item.disabled;
            });
            var at = tabs.indexOf(current);
            var rtl = getComputedStyle(list).direction === 'rtl';
            var next = -1;

            if (event.key === 'ArrowRight')
                next = at + (rtl ? -1 : 1);
            else if (event.key === 'ArrowLeft')
                next = at + (rtl ? 1 : -1);
            else if (event.key === 'Home')
                next = 0;
            else if (event.key === 'End')
                next = tabs.length - 1;

            if (next >= 0 || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();

                var target = tabs[(next + tabs.length) % tabs.length];

                if (target && target !== current) {
                    target.focus();
                    pickTab(target);
                }
            }

            return;
        }

        if (event.key !== 'Escape')
            return;

        var shell = shellOf(event.target);

        if (shell && shell.dataset.drawer === 'open')
            setDrawer(shell, false, true);
    });

    document.addEventListener('change', function (event) {
        var target = event.target;

        if (target instanceof HTMLSelectElement && target.hasAttribute('data-os-autosubmit') && target.form)
            target.form.requestSubmit();
    });

    dark.addEventListener('change', function () {
        document.querySelectorAll('[data-os-theme-toggle]').forEach(function (button) {
            if (modeOf(button) === 'system')
                apply(button, 'system');
        });

        syncAll();
    });

    // Validation with our own messages: a form with data-os-validate does not show the browser's bubbles. A field is checked when it is left and again while it is typed in, and the form
    // when it is sent; the message goes under the field. The texts come from the form: data-msg-required, -number, -min, -max, -minlength, -maxlength, -email, -url ({0} is the limit).
    function validationText(field, kind) {
        var form = field.form;
        var text = field.getAttribute('data-msg-' + kind) || (form && form.getAttribute('data-msg-' + kind)) || '';
        var limit = kind === 'min' ? field.min : kind === 'max' ? field.max : kind === 'minlength' ? field.minLength : kind === 'maxlength' ? field.maxLength : '';

        if (document.documentElement.lang.indexOf('fa') === 0)
            limit = String(limit).replace(/[0-9]/g, function (d) { return String.fromCharCode(0x06F0 + Number(d)); });

        return text.replace('{0}', limit);
    }

    function validationKind(field) {
        var v = field.validity;

        if (v.valid)
            return null;

        if (v.valueMissing)
            return 'required';

        if (v.badInput || (v.typeMismatch && field.type === 'number'))
            return 'number';

        if (v.typeMismatch)
            return field.type === 'email' ? 'email' : 'url';

        if (v.patternMismatch)
            return 'pattern';

        if (v.rangeUnderflow)
            return 'min';

        if (v.rangeOverflow)
            return 'max';

        if (v.tooShort)
            return 'minlength';

        if (v.tooLong)
            return 'maxlength';

        return 'required';
    }

    function showValidation(field) {
        var box = field.closest('.os-field');

        if (!box)
            return true;

        var kind = validationKind(field);
        var message = field.closest('.os-field').querySelector('.os-field-error');

        if (!kind) {
            box.removeAttribute('data-invalid');
            field.removeAttribute('aria-invalid');

            if (message && message.hasAttribute('data-os-own'))
                message.remove();

            return true;
        }

        if (!message) {
            message = document.createElement('p');
            message.className = 'os-field-error';
            message.setAttribute('role', 'alert');
            message.setAttribute('data-os-own', 'true');
            message.id = (field.id || field.name) + '-error';
            message.appendChild(document.createElement('span'));
            box.appendChild(message);
        }

        message.firstElementChild.textContent = validationText(field, kind) || field.validationMessage;
        box.setAttribute('data-invalid', 'true');
        field.setAttribute('aria-invalid', 'true');
        field.setAttribute('aria-describedby', message.id);

        return false;
    }

    function fieldsOf(form) {
        return Array.prototype.filter.call(form.elements, function (field) {
            return field.willValidate && field.name && field.type !== 'hidden' && !field.disabled;
        });
    }

    document.addEventListener('focusout', function (event) {
        var field = event.target;

        if (field instanceof HTMLElement && field.form && field.form.hasAttribute('data-os-validate') && field.willValidate)
            showValidation(field);
    });

    document.addEventListener('input', function (event) {
        var field = event.target;

        if (field instanceof HTMLElement && field.form && field.form.hasAttribute('data-os-validate') && field.getAttribute('aria-invalid') === 'true')
            showValidation(field);
    });

    document.addEventListener('submit', function (event) {
        var form = event.target;

        if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-os-validate') || (event.submitter && event.submitter.formNoValidate))
            return;

        var first = null;

        fieldsOf(form).forEach(function (field) {
            if (!showValidation(field) && !first)
                first = field;
        });

        if (!first)
            return;

        event.preventDefault();
        event.stopImmediatePropagation();
        form.querySelectorAll('[data-busy]').forEach(function (button) {
            button.removeAttribute('data-busy');
            button.removeAttribute('aria-busy');
        });
        first.focus();

        var dialog = form.closest('dialog');

        if (dialog)
            nudge(dialog);
    }, true);

    // Progressive enhancement: on a page whose main area has data-os-enhance, the links and the forms that stay on the same page (a dialog, a page of the grid, a search, a save) run with fetch,
    // and only that area is replaced, with the address kept up to date. Without a script, or when a request fails, they work as plain links and forms.
    var enhanceBusy = false;

    function enhanceArea() {
        return document.querySelector('[data-os-enhance="true"]');
    }

    // The area works for a base address (data-os-base="/items") and every address under it: the list, and a panel opened over it (/items/5).
    function inBase(pathname) {
        var area = enhanceArea();
        var base = (area && area.getAttribute('data-os-base')) || location.pathname;
        var panel = area && area.getAttribute('data-os-panel') === 'true';

        return pathname === base || (panel && pathname.indexOf(base + '/') === 0);
    }

    function samePageState(a, b) {
        return new URL(a, location.href).searchParams.toString() === new URL(b, location.href).searchParams.toString();
    }

    // Scripts that arrive with innerHTML do not run, so the ones of the new area are made again and run (a picture picker in a panel needs its script).
    function runScripts(area) {
        area.querySelectorAll('script').forEach(function (old) {
            var script = document.createElement('script');

            Array.prototype.forEach.call(old.attributes, function (attribute) { script.setAttribute(attribute.name, attribute.value); });
            script.text = old.textContent;
            old.replaceWith(script);
        });
    }

    async function enhanceVisit(url, init, mode) {
        var area = enhanceArea();

        if (!area || enhanceBusy)
            return false;

        enhanceBusy = true;
        area.setAttribute('data-loading', 'true');

        // Once the area has been replaced the answer has been used, so a later mistake must not send the form again.
        var swapped = false;

        try {
            var response = await fetch(url, Object.assign({ credentials: 'same-origin', headers: { 'X-Requested-With': 'os' } }, init || {}));

            if (!(response.headers.get('content-type') || '').includes('text/html'))
                throw new Error('not a page');

            var doc = new DOMParser().parseFromString(await response.text(), 'text/html');
            var next = doc.querySelector('[data-os-enhance="true"]');

            if (!next || !inBase(new URL(response.url).pathname))
                throw new Error('another page');

            // A dialog that is open leaves with its animation before the area changes, unless the answer opens one again (a mistake in the form).
            var open = area.querySelector('dialog[data-contained][open]');

            if (open && !next.querySelector('dialog[data-os-open]')) {
                closeDialog(open);
                await new Promise(function (resolve) { setTimeout(resolve, 290); });
            }

            var from = area.querySelector('.os-grid-scroll');
            var top = from ? from.scrollTop : 0;
            var keepScroll = samePageState(response.url, location.href);

            area.innerHTML = next.innerHTML;
            runScripts(area);
            swapped = true;
            document.title = doc.title;

            var host = document.querySelector('[data-os-toasts]');
            var fresh = doc.querySelector('[data-os-toasts]');

            if (host && fresh)
                host.replaceWith(document.importNode(fresh, true));

            if (mode === 'push' && response.url !== location.href)
                history.pushState(null, '', response.url);

            var to = area.querySelector('.os-grid-scroll');

            if (to && keepScroll)
                to.scrollTop = top;

            startOptional();
            syncPage();
            startToasts();

            return true;
        } catch (error) {
            console.error('os enhance:', error);

            return swapped;
        } finally {
            enhanceBusy = false;
            area.removeAttribute('data-loading');
        }
    }

    document.addEventListener('click', function (event) {
        var area = enhanceArea();

        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !area || !event.target.closest)
            return;

        var link = event.target.closest('a[href]');

        if (!link || !area.contains(link) || link.target || link.hasAttribute('download'))
            return;

        var url = new URL(link.href, location.href);

        if (url.origin !== location.origin || !inBase(url.pathname))
            return;

        event.preventDefault();
        enhanceVisit(url.href, null, 'push').then(function (done) {
            if (!done)
                location.href = url.href;
        });
    });

    document.addEventListener('submit', function (event) {
        var form = event.target;
        var area = enhanceArea();

        if (event.defaultPrevented || !(form instanceof HTMLFormElement) || !area || !area.contains(form))
            return;

        var action = new URL(form.getAttribute('action') || location.href, location.href);

        if (action.origin !== location.origin || !inBase(action.pathname))
            return;

        event.preventDefault();

        var data = new FormData(form);

        if (event.submitter && event.submitter.name)
            data.append(event.submitter.name, event.submitter.value);

        var url = action.href;
        var init = { method: 'POST', body: data };

        if ((form.getAttribute('method') || 'get').toLowerCase() === 'get') {
            action.search = new URLSearchParams(data).toString();
            url = action.href;
            init = null;
        }

        enhanceVisit(url, init, 'push').then(function (done) {
            if (!done)
                form.submit();
        });
    });

    window.addEventListener('popstate', function () {
        if (enhanceArea())
            enhanceVisit(location.href, null, 'none').then(function (done) {
                if (!done)
                    location.reload();
            });
    });

    syncAll();
    syncTabs();
    startOptional();
})();
