import { clampToView, placeBelowOrAbove } from './os-place.js';
import { wireDateFilter } from './os-grid-date.js';
import { storeGet, storeSet } from './os-store.js';

const ROOT = '[data-os-grid-key]';
const SELECTION_ROOT = '[data-os-grid-selection]';
const SELECTION_CELL = '[data-os-grid-selection-cell]';
const COLUMN = '[data-os-grid-column]:not([data-os-grid-column=""])';
const HEADER = `th${COLUMN}`;
const OPTION = '[data-os-grid-option]';
const POPOVER = '[data-os-grid-popover]';
const SEARCH = '[data-os-grid-search]';
const REORDER = '[data-os-grid-reorder]';
const RESIZE = '[data-os-grid-resize]';
const MIN_WIDTH = 56;
const MAX_WIDTH = 1000;
const DEFAULT_WIDTH = 112;

const wired = new WeakSet();
const pending = new Map();
const saving = new Map();
const selectionFallback = new Map();
const selections = new WeakMap();
let popoversWired = false;
let searchesWired = false;
let selectionHistoryWired = false;
let openPopover = null;

export function gridWire(scope, sendPrefs) {
    wireSearches(scope);
    wirePopovers(scope);
    scope.querySelectorAll('.os-grid-filter').forEach(panel => {
        if (!wired.has(panel)) {
            wired.add(panel);
            wireColumnFilter(panel);
        }
    });
    scope.querySelectorAll(ROOT).forEach(root => {
        if (!wired.has(root)) {
            wired.add(root);
            wireGrid(root, sendPrefs);
        }
    });
}

export function getGridSelection(element) {
    const root = element?.closest?.(SELECTION_ROOT);
    return root?.isConnected ? selections.get(root)?.controller ?? null : null;
}

function cleanSearch(text) {
    return text.replace(/\p{Cc}/gu, '').trim();
}

function wireSearches(scope) {
    if (searchesWired || !scope.querySelector(SEARCH))
        return;

    searchesWired = true;
    document.addEventListener('formdata', event => {
        const search = event.target.querySelector(SEARCH);
        if (!search?.name)
            return;

        const term = cleanSearch(search.value);
        if (term)
            event.formData.set(search.name, term);
        else
            event.formData.delete(search.name);
    }, true);
}

function placePopover(panel, trigger) {
    const rect = trigger.getBoundingClientRect();
    const start = getComputedStyle(trigger).direction === 'rtl' ? rect.left : rect.right - panel.offsetWidth;
    panel.style.left = `${clampToView(start, panel.offsetWidth, window.innerWidth)}px`;
    placeBelowOrAbove(panel, rect, 4);
}

function popoverTrigger(panel) {
    return panel.ownerDocument.querySelector(`[popovertarget="${CSS.escape(panel.id)}"]:not([popovertargetaction="hide"])`);
}

function wirePopovers(scope) {
    if (popoversWired || !scope.querySelector(POPOVER))
        return;

    popoversWired = true;

    document.addEventListener('toggle', event => {
        const panel = event.target;

        if (!(panel instanceof HTMLElement) || !panel.matches(POPOVER))
            return;

        const trigger = popoverTrigger(panel);

        if (event.newState === 'open' && trigger) {
            openPopover = panel;
            trigger.setAttribute('aria-expanded', 'true');
            placePopover(panel, trigger);
        } else {
            if (openPopover === panel)
                openPopover = null;

            trigger?.setAttribute('aria-expanded', 'false');
        }
    }, true);

    function dismiss() {
        if (openPopover?.matches(':popover-open'))
            openPopover.hidePopover();

        openPopover = null;
    }

    document.addEventListener('scroll', event => {
        if (openPopover && !openPopover.contains(event.target))
            dismiss();
    }, true);

    window.addEventListener('resize', dismiss);
}

function wireColumnFilter(panel) {
    const form = panel.querySelector('form');
    if (!form)
        return;

    const choiceFilter = panel.querySelector('[data-os-grid-choice-filter]');
    if (choiceFilter) {
        wireChoiceFilter(panel, form, choiceFilter);
        return;
    }

    const dateFilter = form.querySelector('[data-os-grid-date]');
    if (dateFilter) {
        wireDateFilter(panel, form, dateFilter, () => popoverTrigger(panel)?.focus({ preventScroll: true }));
        return;
    }

    const range = panel.querySelector('[data-os-grid-range]');
    const checkRange = range ? wireRangeFilter(form, range) : null;

    const cancel = panel.querySelector('[data-os-grid-filter-cancel]');
    if (!cancel)
        return;

    const inputs = Array.from(form.querySelectorAll('input[name]:not([type="hidden"]):not(:disabled)'))
        .filter(input => input.name);

    function trackChanges() {
        cancel.disabled = !inputs.some(input => input.value !== input.defaultValue || input.validity.badInput);
    }

    trackChanges();
    form.addEventListener('input', trackChanges);
    form.addEventListener('change', trackChanges);
    cancel.addEventListener('click', event => {
        event.preventDefault();
        panel.hidePopover();
        popoverTrigger(panel)?.focus({ preventScroll: true });
    });
    panel.addEventListener('beforetoggle', event => {
        if (event.newState !== 'open')
            return;

        // Keep submitted values available to navigation until the menu opens again.
        HTMLFormElement.prototype.reset.call(form);
        checkRange?.();
        cancel.disabled = true;
    });
}

function wireRangeFilter(form, range) {
    const bounds = Array.from(range.querySelectorAll('input[type="number"]'));
    const [from, to] = bounds;
    const confirm = form.querySelector('button[type="submit"]');
    const error = range.querySelector('[data-os-grid-range-error]');
    const hasApplied = bounds.some(bound => bound.defaultValue !== '');

    function checkRange() {
        const malformed = bounds.find(bound => {
            const { badInput, rangeUnderflow, rangeOverflow, stepMismatch } = bound.validity;
            return badInput || rangeUnderflow || rangeOverflow || stepMismatch ||
                (bound.value !== '' && !Number.isFinite(bound.valueAsNumber));
        });
        const invalid = malformed ?? (from.valueAsNumber > to.valueAsNumber ? to : null);
        const message = malformed ? error.dataset.invalidBound : invalid ? error.dataset.inverted : '';

        if (error.textContent !== message)
            error.textContent = message;
        error.hidden = !invalid;

        for (const bound of bounds) {
            const marked = bound === invalid;
            bound.setCustomValidity(marked ? message : '');
            if (marked) {
                bound.setAttribute('aria-invalid', 'true');
                bound.setAttribute('aria-describedby', error.id);
            } else {
                bound.removeAttribute('aria-invalid');
                bound.removeAttribute('aria-describedby');
            }
        }

        confirm.disabled = !hasApplied && !invalid && bounds.every(bound => bound.value === '');
        return !confirm.disabled && !invalid;
    }

    range.addEventListener('input', checkRange);
    range.addEventListener('change', checkRange);
    range.addEventListener('invalid', checkRange, true);
    form.addEventListener('submit', event => {
        if (!checkRange())
            event.preventDefault();
    });
    form.addEventListener('formdata', event => {
        for (const bound of bounds) {
            if (bound.value === '')
                event.formData.delete(bound.name);
        }
    });
    checkRange();
    return checkRange;
}

function matchChoice(text) {
    return cleanSearch(text).normalize('NFKC').toLocaleLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/آ/g, 'ا');
}

function wireChoiceFilter(panel, form, group) {
    const search = group.querySelector('[data-os-grid-text-search-input]');
    const clearSearch = group.querySelector('[data-os-grid-text-clear-search]');
    const selectAll = group.querySelector('[data-os-grid-text-select-all]');
    const label = group.querySelector('[data-os-grid-text-select-label]');
    const others = group.querySelector('[data-os-grid-text-other]');
    const list = group.querySelector('[data-os-grid-text-list]');
    const scroll = group.querySelector('[data-os-grid-text-scroll]');
    const status = group.querySelector('[data-os-grid-text-status]');
    const submission = group.querySelector('[data-os-grid-text-submission]');
    const cancel = form.querySelector('[data-os-grid-filter-cancel]');
    const confirm = form.querySelector('[type="submit"]');
    const { osGridTextChoices: action, osGridTextEqual: equalName, osGridTextSearch: searchName,
        osGridTextMax: maxChoices } = group.dataset;
    const url = action ? new URL(action, location.href) : null;
    const fields = new URLSearchParams(new FormData(form));
    const appliedTerm = cleanSearch(search?.defaultValue ?? '');
    const appliedPicks = fields.getAll(equalName);
    const fixedOptions = Array.from(list.querySelectorAll('input[type="checkbox"]'), checkbox => ({
        checkbox, row: checkbox.closest('label'), text: matchChoice(checkbox.nextElementSibling.textContent),
        value: matchChoice(checkbox.value)
    }));
    const fixedValues = new Set(fixedOptions.filter(option => !option.checkbox.disabled).map(option => option.checkbox.value));
    const defaults = fixedOptions.filter(option => !option.checkbox.disabled && option.checkbox.defaultChecked).map(option => option.checkbox.value);
    const number = new Intl.NumberFormat(document.documentElement.lang || undefined);
    let draft = null;
    let wholeTerm = null;
    let choices = new Map();
    let hasMore = false;
    let timer;
    let request;
    let ready = false;

    fields.delete(equalName);
    fields.delete(searchName);
    for (const [name, value] of fields) {
        if (name === 'term' || name.startsWith('f.'))
            url?.searchParams.append(name, value);
    }

    const searchTerm = () => cleanSearch(search?.value ?? '');
    const selection = () => new Set(url ? choices.keys() : fixedValues);

    function show(message) {
        status.textContent = message ? status.dataset[message] : '';
        status.hidden = !message;
    }

    function update(message) {
        const term = searchTerm();
        const fixedAll = !url && draft?.size === fixedValues.size && [...fixedValues].every(value => draft.has(value));
        const modeChanged = draft === null ? appliedPicks.length > 0
            : appliedPicks.length !== draft.size || appliedPicks.some(value => !draft.has(value));
        const dirty = Boolean(url && term !== appliedTerm) || (modeChanged && (!fixedAll || appliedPicks.length > 0));
        const matchCount = draft === null ? choices.size : [...choices.keys()].filter(value => draft.has(value)).length;
        const outside = draft === null ? 0 : draft.size - matchCount;
        const all = choices.size > 0 && matchCount === choices.size;
        const implicit = draft === null || fixedAll || (wholeTerm === term && all && outside === 0 && !hasMore);
        const currentFields = new URLSearchParams(fields);
        const pending = implicit ? (url && term ? [[searchName, term]] : []) : [...draft].map(value => [equalName, value]);

        for (const [name, value] of pending)
            currentFields.append(name, value);

        // Leave room for the path and request line when serializing exact values into a GET.
        const tooMany = (!implicit && draft.size > Number(maxChoices)) || currentFields.toString().length > 7000;

        for (const [value, checkbox] of choices)
            checkbox.checked = draft === null || draft.has(value);

        if (clearSearch)
            clearSearch.hidden = search.value.length === 0;
        selectAll.checked = all;
        selectAll.indeterminate = matchCount > 0 && !all;
        selectAll.disabled = !ready || !choices.size;
        label.textContent = hasMore ? label.dataset.listed : term ? label.dataset.matching : label.dataset.all;
        others.textContent = outside ? others.dataset.format.replace('{0}', number.format(outside)) : '';
        cancel.disabled = !dirty;
        const selected = implicit ? (url ? choices.size : fixedValues.size) : draft.size;
        confirm.disabled = !ready || !dirty || tooMany || selected === 0;
        show(message || (tooMany ? 'limit' : hasMore ? 'more' : choices.size === 0 ? 'empty' : ''));

        return pending;
    }

    function choicesFrom(values) {
        choices = new Map();
        const rows = new DocumentFragment();

        for (const value of values) {
            if (choices.has(value))
                continue;

            const row = document.createElement('label');
            row.className = 'os-grid-filter-option';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = value;
            const text = document.createElement('bdi');
            text.textContent = value;
            text.title = value;
            row.append(checkbox, text);
            rows.append(row);
            choices.set(value, checkbox);
        }

        list.replaceChildren(rows);
        scroll.scrollTop = 0;
    }

    function filterFixedOptions() {
        const term = matchChoice(searchTerm());
        choices = new Map();
        for (const { checkbox, row, text, value } of fixedOptions) {
            row.hidden = !text.includes(term) && !value.includes(term);
            if (!row.hidden && !checkbox.disabled)
                choices.set(checkbox.value, checkbox);
        }

        scroll.scrollTop = 0;
        ready = true;
        update();
    }

    async function load() {
        const current = new AbortController();
        request = current;
        url.searchParams.set('q', searchTerm());

        try {
            const response = await fetch(url, {
                credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: current.signal
            });
            if (!response.ok)
                throw new Error();

            const { values, hasMore: more } = await response.json();
            if (current.signal.aborted)
                return;

            choicesFrom(values);
            hasMore = more;
            ready = true;
            update();
        } catch {
            if (!current.signal.aborted)
                update('error');
        }
    }

    function stopLoading() {
        clearTimeout(timer);
        request?.abort();
    }

    function queueLoad(delay) {
        stopLoading();
        choicesFrom([]);
        hasMore = false;
        ready = false;
        update('loading');
        timer = setTimeout(load, delay);
    }

    function dismiss() {
        panel.hidePopover();
        popoverTrigger(panel)?.focus({ preventScroll: true });
    }

    function refresh(delay) {
        if (url)
            queueLoad(delay);
        else
            filterFixedOptions();
    }

    if (url && url.origin !== location.origin) {
        update('error');
        return;
    }

    panel.addEventListener('beforetoggle', event => {
        if (event.newState === 'open') {
            if (search)
                search.value = appliedTerm;

            const initial = appliedPicks.length ? appliedPicks : defaults;
            draft = initial.length ? new Set(initial) : null;
            wholeTerm = null;
            refresh(0);
        } else {
            stopLoading();
        }
    });
    search?.addEventListener('input', () => refresh(180));
    search?.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !url)
            event.preventDefault();

        if (event.key === 'Escape') {
            event.preventDefault();
            dismiss();
        }
    });
    clearSearch?.addEventListener('click', () => {
        search.value = '';
        search.focus();
        refresh(0);
    });
    list.addEventListener('change', event => {
        const checkbox = event.target;
        draft ??= selection();
        wholeTerm = null;
        if (checkbox.checked)
            draft.add(checkbox.value);
        else
            draft.delete(checkbox.value);

        update();
    });
    selectAll.addEventListener('change', () => {
        draft ??= selection();
        wholeTerm = null;

        if (selectAll.checked) {
            if (url && !hasMore && [...draft].every(value => choices.has(value)))
                wholeTerm = searchTerm();

            for (const value of choices.keys())
                draft.add(value);
        } else {
            for (const value of choices.keys())
                draft.delete(value);
        }

        update();
    });
    cancel.addEventListener('click', dismiss);
    form.addEventListener('submit', event => {
        const pending = update();
        if (confirm.disabled) {
            event.preventDefault();
            return;
        }

        submission.replaceChildren(...pending.map(([name, value]) => {
            const input = document.createElement('input');
            input.type = 'hidden';
            input.name = name;
            input.value = value;
            return input;
        }));
    });
}

function parseJson(value) {
    try {
        return JSON.parse(value || 'null');
    } catch {
        return null;
    }
}

function wireSelection(root) {
    const identity = root.dataset.osGridSelection;
    const toggle = root.querySelector('[data-os-grid-selection-toggle]');

    if (!identity || !toggle || toggle.closest(SELECTION_ROOT) !== root)
        return;

    const own = selector => Array.from(root.querySelectorAll(selector)).filter(node => node.closest(SELECTION_ROOT) === root);
    const [master] = own('[data-os-grid-selection-all]');
    const [summary] = own('[data-os-grid-selection-summary]');
    const count = summary?.querySelector('[data-os-grid-selection-count]');
    const away = summary?.querySelector('[data-os-grid-selection-away]');
    const clear = summary?.querySelector('[data-os-grid-selection-clear]');
    const cells = own(SELECTION_CELL);
    const rows = new Map(own('[data-os-grid-selection-row]').map(input =>
        [input, { id: input.dataset.osGridSelectionRow, row: input.closest('tr') }]));
    const pageIds = new Set(Array.from(rows.values(), item => item.id));
    const locale = new Intl.NumberFormat(root.ownerDocument.documentElement.lang || undefined);
    const key = `os:grid-selection:${identity}`;
    const transient = root.hasAttribute('data-os-grid-selection-transient');
    const query = root.dataset.osGridSelectionQuery ?? '';
    let enabled = false;
    let selected = new Set();

    function selectedOnPage() {
        return [...pageIds].filter(id => selected.has(id)).length;
    }

    function render() {
        toggle.setAttribute('aria-pressed', String(enabled));
        cells.forEach(cell => { cell.hidden = !enabled; });
        for (const [input, item] of rows) {
            input.checked = selected.has(item.id);
            input.disabled = !enabled;
            item.row?.toggleAttribute('data-os-grid-row-selected', enabled && input.checked);
        }

        const onPage = selectedOnPage();
        if (master) {
            master.checked = pageIds.size > 0 && onPage === pageIds.size;
            master.indeterminate = onPage > 0 && !master.checked;
            master.disabled = !enabled || pageIds.size === 0;
        }

        if (summary)
            summary.hidden = selected.size === 0;
        if (count)
            count.textContent = count.dataset.osGridSelectionCount.replace('{0}', locale.format(selected.size));
        if (away) {
            const offPage = selected.size - onPage;
            away.hidden = offPage === 0;
            away.textContent = away.dataset.osGridSelectionAway.replace('{0}', locale.format(offPage));
        }
        if (clear)
            clear.disabled = selected.size === 0;
    }

    function save() {
        if (transient)
            return;

        const value = JSON.stringify({ query, enabled, ids: [...selected] });
        if (storeSet(key, value, 'session'))
            selectionFallback.delete(key);
        else
            selectionFallback.set(key, value);
    }

    function refresh() {
        if (transient) {
            render();
            return;
        }

        const saved = parseJson(selectionFallback.get(key) ?? storeGet(key, 'session'));
        enabled = saved?.enabled === true;
        selected = new Set(saved?.query === query && Array.isArray(saved.ids)
            ? saved.ids.filter(id => typeof id === 'string' && id.length > 0) : []);
        if (saved && saved.query !== query)
            save();

        render();
    }

    toggle.addEventListener('click', () => {
        enabled = !enabled;
        save();
        render();
    });

    root.addEventListener('change', event => {
        const input = event.target;
        const item = rows.get(input);
        if (!enabled || (input !== master && !item))
            return;

        for (const id of input === master ? pageIds : [item.id]) {
            if (input.checked)
                selected.add(id);
            else
                selected.delete(id);
        }

        save();
        render();
    });

    clear?.addEventListener('click', () => {
        selected.clear();
        save();
        render();
        toggle.focus({ preventScroll: true });
    });

    refresh();
    selections.set(root, {
        refresh,
        controller: {
            read() {
                return { ids: [...selected], offPage: selected.size - selectedOnPage() };
            },
            clear(ids) {
                if (!root.isConnected || !Array.isArray(ids))
                    return;

                const before = selected.size;
                ids.forEach(id => selected.delete(id));
                if (selected.size !== before) {
                    save();
                    render();
                }
            }
        }
    });
    if (!selectionHistoryWired) {
        selectionHistoryWired = true;
        window.addEventListener('pageshow', event => {
            if (event.persisted)
                document.querySelectorAll(SELECTION_ROOT).forEach(current => selections.get(current)?.refresh());
        });
    }
}

function boundedWidth(value, minimum = MIN_WIDTH) {
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, minimum, Math.round(value)));
}

function normalize(layout, keys, defaults, minimums, pinButtons) {
    const known = new Set(keys);
    const unique = values => [...new Set((Array.isArray(values) ? values : []).filter(key => known.has(key)))];
    const widths = Object.create(null);
    const order = unique([...(Array.isArray(layout?.order) ? layout.order : []), ...keys]);
    const hidden = unique(layout?.hidden ?? defaults);

    if (hidden.length === keys.length)
        hidden.splice(hidden.indexOf(order[0]), 1);

    keys.forEach(key => {
        if (typeof layout?.widths?.[key] === 'number' && Number.isFinite(layout.widths[key]))
            widths[key] = boundedWidth(layout.widths[key], minimums.get(key));
    });

    const pinned = pinButtons.has(layout?.pinned) ? layout.pinned : undefined;
    return { order, hidden, widths, compact: layout?.compact === true, pinned };
}

// Reorder the keyed slots only; an unkeyed row header or action cell keeps its place.
function reorder(container, children, attribute, order) {
    const byKey = new Map(children.map(child => [child.getAttribute(attribute), child]));
    let position = 0;
    const ordered = order.map(key => byKey.get(key)).filter(Boolean);
    const movable = new Set(ordered);
    const next = Array.from(container.children).map(child => movable.has(child) ? ordered[position++] : child);

    for (let index = 0; index < next.length; index++) {
        if (next[index] !== container.children[index])
            container.insertBefore(next[index], container.children[index] || null);
    }
}

function wireGrid(root, sendPrefs) {
    wireSelection(root);
    const table = root.querySelector('.os-grid');
    const head = table?.tHead?.rows[0];
    const headers = Array.from(head?.cells || []).filter(cell => !cell.matches(SELECTION_CELL));
    const keyed = new Map(headers.filter(cell => cell.matches(HEADER)).map(cell => [cell.dataset.osGridColumn, cell]));

    if (keyed.size === 0)
        return;

    const keys = [...keyed.keys()];
    const gridKey = root.dataset.osGridKey;
    const scroll = table.closest('.os-grid-scroll');
    const pinButtons = new Map(Array.from(root.querySelectorAll('[data-os-grid-pin]'))
        .map(button => [button.dataset.osGridPin, button]).filter(([key]) => keyed.has(key)));
    const defaults = keys.filter(key => keyed.get(key).dataset.osGridDefaultHidden === 'true');
    const options = Array.from(root.querySelectorAll(OPTION));
    const list = options[0]?.parentElement;
    const selectAll = root.querySelector('[data-os-grid-select-all]');
    const reset = root.querySelector('[data-os-grid-reset]');
    const density = root.querySelector('[data-os-grid-toggle-compact]');
    const count = root.querySelector('[data-os-grid-count]');
    const number = count ? new Intl.NumberFormat(root.ownerDocument.documentElement.lang || undefined) : null;
    const saveStatus = root.querySelector('[data-os-grid-save-status]');
    const savePhases = saveStatus?.querySelectorAll('[data-os-grid-save-phase]');
    const retry = saveStatus?.querySelector('[data-os-grid-save-retry]');
    const panel = saveStatus?.closest(POPOVER);
    const trigger = panel ? root.querySelector(`[popovertarget="${CSS.escape(panel.id)}"]`) : null;
    const originalWidths = new Map(headers.map(cell => [cell, cell.style.inlineSize]));
    const automaticWidths = new Map();
    const minimums = new Map([...keyed].map(([key, cell]) => {
        const minimum = getComputedStyle(cell).minInlineSize;
        return [key, minimum.endsWith('px') ? Math.ceil(parseFloat(minimum)) : MIN_WIDTH];
    }));
    const desired = pending.get(gridKey) ?? parseJson(root.dataset.osGridLayout);
    let layout = normalize(desired, keys, defaults, minimums, pinButtons);
    let dragged = null;
    let panelDrag = null;
    let drop = null;
    let resize = null;
    let hideOptional = false;

    function shown(cell) {
        return !cell.hidden && !(hideOptional && cell.dataset.osGridHideCompact === 'true');
    }

    function sizeTable() {
        if (Object.keys(layout.widths).length === 0) {
            if (automaticWidths.size > 0) {
                for (const cell of headers)
                    cell.style.inlineSize = originalWidths.get(cell);

                automaticWidths.clear();
                table.removeAttribute('data-os-grid-sized');
                table.style.removeProperty('--os-grid-layout-size');
            }

            return;
        }

        if (automaticWidths.size === 0) {
            for (const cell of headers)
                automaticWidths.set(cell, Math.round(cell.getBoundingClientRect().width) || DEFAULT_WIDTH);
        }

        let total = 0;

        for (const cell of headers) {
            const key = cell.dataset.osGridColumn;
            const fallback = automaticWidths.get(cell);
            const width = layout.widths[key] ?? (key ? boundedWidth(fallback, minimums.get(key)) : fallback);
            cell.style.inlineSize = `${width}px`;

            if (shown(cell))
                total += width;
        }

        table.setAttribute('data-os-grid-sized', '');
        table.style.setProperty('--os-grid-layout-size', `${total}px`);
    }

    function captureWidths() {
        const widths = Object.assign(Object.create(null), layout.widths);

        // Only a sized layout persists the visible columns' pixel widths.
        for (const [key, cell] of keyed) {
            if (shown(cell) && widths[key] === undefined) {
                const width = cell.getBoundingClientRect().width;

                if (width > 0)
                    widths[key] = boundedWidth(width, minimums.get(key));
            }
        }

        return widths;
    }

    function show() {
        const hidden = new Set(layout.hidden);
        // Keep a configured column visible even when all remaining columns are optional in compact mode.
        hideOptional = layout.compact && keys.some(key => !hidden.has(key) && keyed.get(key).dataset.osGridHideCompact !== 'true');
        const pinnedHeader = keyed.get(layout.pinned);
        const activePin = pinnedHeader && !hidden.has(layout.pinned) &&
            (!hideOptional || pinnedHeader.dataset.osGridHideCompact !== 'true') ? layout.pinned : undefined;
        const displayOrder = activePin ? [activePin, ...layout.order.filter(key => key !== activePin)] : layout.order;
        root.dataset.osGridCompact = String(layout.compact);
        if (density) {
            density.setAttribute('aria-pressed', String(layout.compact));
            density.title = layout.compact ? density.dataset.osGridRegularLabel : density.getAttribute('aria-label');
        }

        for (const row of table.rows) {
            const cells = Array.from(row.cells).filter(cell => cell.matches(COLUMN));
            reorder(row, cells, 'data-os-grid-column', displayOrder);
            for (const cell of cells) {
                const key = cell.dataset.osGridColumn;
                cell.hidden = hidden.has(key);
                if (key === activePin)
                    cell.dataset.stick = 'start';
                else if (cell.dataset.stick === 'start')
                    delete cell.dataset.stick;
            }
        }

        keyed.forEach((cell, key) => { cell.draggable = keys.length > 1 && key !== activePin; });
        for (const [key, button] of pinButtons) {
            button.querySelector('.os-btn-text').textContent = key === layout.pinned
                ? button.dataset.osGridUnpinLabel
                : button.dataset.osGridPinLabel;
        }

        if (list)
            reorder(list, options, 'data-os-grid-option', layout.order);

        options.forEach(option => {
            const key = option.dataset.osGridOption;
            const visible = option.querySelector('[data-os-grid-visible]');

            if (visible) {
                visible.checked = !hidden.has(key);
                visible.disabled = visible.checked && hidden.size === keys.length - 1;
            }
        });

        if (selectAll) {
            selectAll.checked = hidden.size === 0;
            selectAll.indeterminate = hidden.size > 0;
            selectAll.disabled = keys.length === 1;
        }

        if (count)
            count.textContent = count.dataset.osGridCount
                .replace('{0}', number.format(keys.length - hidden.size))
                .replace('{1}', number.format(keys.length));

        sizeTable();
        if (activePin)
            scroll?.style.setProperty('--os-grid-pin-width', `${pinnedHeader.getBoundingClientRect().width}px`);
        else
            scroll?.style.removeProperty('--os-grid-pin-width');
    }

    function showSaveStatus(phase) {
        saveStatus.dataset.osGridSaveStatus = phase;

        for (const item of savePhases)
            item.hidden = item.dataset.osGridSavePhase !== phase;

        retry.hidden = phase !== 'failed';

        if (panel === openPopover && trigger)
            placePopover(panel, trigger);
    }

    function save(capture = true) {
        if (capture && Object.keys(layout.widths).length > 0)
            layout.widths = captureWidths();

        const snapshot = { order: [...layout.order], hidden: [...layout.hidden], widths: { ...layout.widths }, compact: layout.compact, pinned: layout.pinned };
        pending.set(gridKey, snapshot);

        if (saveStatus && typeof sendPrefs === 'function') {
            showSaveStatus('saving');
            const previous = saving.get(gridKey) ?? Promise.resolve();
            const next = previous.then(async () => {
                if (pending.get(gridKey) !== snapshot)
                    return;

                let response;

                try {
                    response = await sendPrefs({ table: gridKey, layout: JSON.stringify(snapshot) });
                } catch {
                    // The layout stays in memory so another change can retry the same table.
                }

                if (pending.get(gridKey) === snapshot)
                    showSaveStatus(response?.status === 204 ? 'saved' : 'failed');
            });
            saving.set(gridKey, next);
            next.then(() => {
                if (saving.get(gridKey) === next)
                    saving.delete(gridKey);
            });
        }
    }

    function move(key, index) {
        const current = layout.order.indexOf(key);

        if (current < 0 || index < 0 || index >= keys.length || index === current)
            return;

        layout.order.splice(current, 1);
        layout.order.splice(index, 0, key);
        show();
        save();
    }

    function startPanelPreview(drag) {
        const origin = list.getBoundingClientRect().top + list.clientTop - list.scrollTop;
        const rows = Array.from(list.children).filter(row => row.matches(OPTION)).map(row => {
            const rect = row.getBoundingClientRect();
            return { row, top: rect.top - origin, height: rect.height };
        });
        const from = rows.findIndex(item => item.row === drag.source);
        const source = rows[from];

        if (!source)
            return;

        const previous = rows[from - 1];
        const spacing = Math.max(0, rows[from + 1]
            ? rows[from + 1].top - source.top - source.height
            : previous ? source.top - previous.top - previous.height : 0);
        const gap = root.ownerDocument.createElement('div');
        gap.setAttribute('data-os-grid-reorder-gap', '');
        gap.setAttribute('aria-hidden', 'true');
        gap.hidden = true;
        const ghost = drag.source.cloneNode(true);
        ghost.removeAttribute('data-os-grid-option');
        ghost.removeAttribute('id');
        ghost.setAttribute('data-os-grid-reorder-ghost', '');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        ghost.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));

        for (const overlay of [gap, ghost])
            overlay.style.setProperty('--os-grid-reorder-height', `${source.height}px`);

        drag.preview = { rows, from, source, spacing, gap, ghost };
        drag.scroller = list.scrollHeight > list.clientHeight ? list : list.closest(POPOVER);
        drag.source.setAttribute('data-os-grid-drag-source', '');
        list.setAttribute('data-os-grid-dragging', '');
        list.append(gap, ghost);
    }

    function previewPanelPosition(drag, index) {
        if (drag.index === index)
            return;

        drag.index = index;
        const { rows, from, source, spacing, gap } = drag.preview;
        const to = index < 0 ? from : index;
        const span = source.height + spacing;

        // Keep the DOM and hit bounds in their original order until the drop.
        rows.forEach(({ row }, position) => {
            const shift = from < position && position <= to ? -span : to <= position && position < from ? span : 0;
            row.style.setProperty('--os-grid-reorder-shift', `${shift}px`);
        });

        const target = rows[to];
        const top = to > from ? target.top + target.height + spacing - span : target.top;
        gap.style.setProperty('--os-grid-reorder-top', `${top}px`);
        gap.hidden = index < 0;
    }

    function updatePanelPreview(drag) {
        const bounds = list.getBoundingClientRect();
        const origin = bounds.top + list.clientTop - list.scrollTop;
        const { rows, from, source, ghost } = drag.preview;
        const limit = rows.at(-1).top + rows.at(-1).height - source.height;
        const ghostTop = Math.max(0, Math.min(drag.y - origin - drag.offset, limit));
        ghost.style.setProperty('--os-grid-reorder-top', `${ghostTop}px`);

        const scroller = drag.scroller;
        const viewport = scroller?.getBoundingClientRect();
        const viewTop = viewport ? viewport.top + scroller.clientTop : bounds.top;
        const top = Math.max(bounds.top, viewTop);
        const bottom = Math.min(bounds.bottom, viewport ? viewTop + scroller.clientHeight : bounds.bottom);

        if (drag.x < bounds.left || drag.x > bounds.right || drag.y < top || drag.y > bottom) {
            previewPanelPosition(drag, -1);
            return 0;
        }

        const position = drag.y - origin;
        const before = rows.findIndex((item, index) => index !== from && position < item.top + item.height / 2);
        const index = before < 0 ? rows.length - 1 : before - Number(before > from);
        previewPanelPosition(drag, index);

        if (!scroller || scroller.scrollHeight <= scroller.clientHeight)
            return 0;

        const edge = Math.min(20, (bottom - top) / 3);

        if (drag.y < top + edge && scroller.scrollTop > 0)
            return -Math.ceil((top + edge - drag.y) / 2);

        if (drag.y > bottom - edge && scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight)
            return Math.ceil((drag.y - (bottom - edge)) / 2);

        return 0;
    }

    function scrollPanel(drag, distance) {
        if (drag.frame || !distance)
            return;

        drag.frame = requestAnimationFrame(() => {
            drag.frame = 0;

            if (panelDrag !== drag || !list.isConnected)
                return;

            const step = updatePanelPreview(drag);
            const before = drag.scroller.scrollTop;
            drag.scroller.scrollTop += step;

            if (before !== drag.scroller.scrollTop)
                scrollPanel(drag, updatePanelPreview(drag));
        });
    }

    function stopPanelDrag(keep) {
        const drag = panelDrag;
        panelDrag = null;

        if (!drag)
            return;

        if (drag.frame)
            cancelAnimationFrame(drag.frame);

        if (drag.preview) {
            list.removeAttribute('data-os-grid-dragging');
            drag.source.removeAttribute('data-os-grid-drag-source');
            drag.preview.rows.forEach(({ row }) => row.style.removeProperty('--os-grid-reorder-shift'));
            drag.preview.gap.remove();
            drag.preview.ghost.remove();
        }

        if (drag.handle.hasPointerCapture(drag.id))
            drag.handle.releasePointerCapture(drag.id);

        if (keep && drag.index >= 0) {
            move(drag.key, drag.index);
            drag.handle.focus({ preventScroll: true });
        }
    }

    function clearDrop() {
        drop?.removeAttribute('data-os-grid-drop');
        drop = null;
    }

    function stopResize(event, keep) {
        if (resize?.id !== event.pointerId)
            return;

        const { handle, key, width, previous, changed } = resize;
        resize = null;
        handle.removeAttribute('data-os-grid-resizing');

        if (!changed)
            return;

        if (keep && layout.widths[key] !== width)
            save();
        else
            layout.widths = previous;

        show();
    }

    root.addEventListener('change', event => {
        const target = event.target;

        if (target === selectAll) {
            layout.hidden = selectAll.checked ? [] : layout.order.slice(1);
        } else if (target.matches('[data-os-grid-visible]')) {
            const key = target.closest(OPTION)?.dataset.osGridOption;

            if (!keyed.has(key))
                return;

            if (target.checked)
                layout.hidden = layout.hidden.filter(item => item !== key);
            else if (!layout.hidden.includes(key) && layout.hidden.length < keys.length - 1)
                layout.hidden.push(key);
        } else {
            return;
        }

        show();
        save();
    });

    reset?.addEventListener('click', () => {
        layout = normalize({ compact: layout.compact }, keys, defaults, minimums, pinButtons);
        show();
        save();
    });

    for (const [key, button] of pinButtons) {
        button.addEventListener('click', () => {
            const menu = button.closest(POPOVER);
            const opener = popoverTrigger(menu);
            menu.hidePopover();

            layout.pinned = layout.pinned === key ? undefined : key;
            show();
            if (layout.pinned && scroll)
                scroll.scrollLeft = 0;
            opener?.focus({ preventScroll: Boolean(layout.pinned) });
            save(false);
        });
    }

    density?.addEventListener('click', () => {
        layout.compact = !layout.compact;
        show();
        save(false);
    });

    retry?.addEventListener('click', () => {
        if (saveStatus.dataset.osGridSaveStatus === 'failed') {
            (selectAll?.disabled ? reset : selectAll)?.focus({ preventScroll: true });
            save();
        }
    });

    if (keys.length > 1 && list) {
        list.addEventListener('keydown', event => {
            const handle = event.target.closest(REORDER);

            if (!handle || panelDrag || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown'))
                return;

            const key = handle.closest(OPTION).dataset.osGridOption;
            const index = layout.order.indexOf(key) + (event.key === 'ArrowUp' ? -1 : 1);
            event.preventDefault();
            move(key, index);
            handle.focus();
        });

        list.addEventListener('pointerdown', event => {
            const handle = event.target.closest(REORDER);
            const source = handle?.closest(OPTION);

            if (!source || handle.disabled || event.button !== 0 || panelDrag)
                return;

            panelDrag = {
                id: event.pointerId, key: source.dataset.osGridOption, handle, source,
                start: event.clientY, offset: event.clientY - source.getBoundingClientRect().top,
                x: event.clientX, y: event.clientY, index: -1, frame: 0
            };
            handle.setPointerCapture(event.pointerId);
        });

        list.addEventListener('pointermove', event => {
            if (panelDrag?.id !== event.pointerId)
                return;

            if (!panelDrag.preview && Math.abs(event.clientY - panelDrag.start) >= 4)
                startPanelPreview(panelDrag);

            if (!panelDrag.preview)
                return;

            panelDrag.x = event.clientX;
            panelDrag.y = event.clientY;
            scrollPanel(panelDrag, updatePanelPreview(panelDrag));
        });

        list.addEventListener('pointerup', event => {
            if (panelDrag?.id === event.pointerId) {
                if (panelDrag.preview) {
                    panelDrag.x = event.clientX;
                    panelDrag.y = event.clientY;
                    updatePanelPreview(panelDrag);
                }

                stopPanelDrag(true);
            }
        });

        for (const eventName of ['pointercancel', 'lostpointercapture']) {
            list.addEventListener(eventName, event => {
                if (panelDrag?.id === event.pointerId)
                    stopPanelDrag(false);
            });
        }

        list.closest(POPOVER)?.addEventListener('toggle', event => {
            if (event.newState === 'closed')
                stopPanelDrag(false);
        });
    }

    table.addEventListener('dragstart', event => {
        const header = event.target.closest(HEADER);

        if (!header?.draggable || resize || !event.dataTransfer)
            return;

        dragged = header.dataset.osGridColumn;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragged);
    });

    table.addEventListener('dragover', event => {
        const header = event.target.closest(HEADER);

        if (!dragged || !header?.draggable || header.dataset.osGridColumn === dragged) {
            clearDrop();
            return;
        }

        event.preventDefault();
        clearDrop();
        drop = header;
        drop.setAttribute('data-os-grid-drop', '');
        event.dataTransfer.dropEffect = 'move';
    });

    table.addEventListener('drop', event => {
        const header = event.target.closest(HEADER);

        if (!dragged || !header?.draggable)
            return;

        event.preventDefault();
        move(dragged, layout.order.indexOf(header.dataset.osGridColumn));
        clearDrop();
        dragged = null;
    });

    table.addEventListener('dragend', () => {
        dragged = null;
        clearDrop();
    });

    table.addEventListener('pointerdown', event => {
        const handle = event.target.closest(RESIZE);
        const header = handle?.closest(HEADER);

        if (!header || event.button !== 0 || resize)
            return;

        const key = header.dataset.osGridColumn;
        const direction = getComputedStyle(header).direction === 'rtl' ? -1 : 1;
        const width = boundedWidth(header.getBoundingClientRect().width, minimums.get(key));
        resize = { id: event.pointerId, handle, key, direction, x: event.clientX, width, previous: layout.widths, changed: false };
        handle.setAttribute('data-os-grid-resizing', '');
        handle.setPointerCapture(event.pointerId);
        event.preventDefault();
    });

    table.addEventListener('pointermove', event => {
        if (resize?.id !== event.pointerId)
            return;

        const { key, width, direction, x } = resize;
        const next = boundedWidth(width + direction * (event.clientX - x), minimums.get(key));

        if (!resize.changed) {
            if (next === width)
                return;

            layout.widths = captureWidths();
            resize.changed = true;
        }

        layout.widths[key] = next;
        sizeTable();
    });

    table.addEventListener('pointerup', event => stopResize(event, true));
    table.addEventListener('pointercancel', event => stopResize(event, false));
    table.addEventListener('lostpointercapture', event => stopResize(event, false));

    table.addEventListener('keydown', event => {
        const handle = event.target.closest(RESIZE);
        const header = handle?.closest(HEADER);

        if (!header || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight'))
            return;

        const key = header.dataset.osGridColumn;
        const side = getComputedStyle(header).direction === 'rtl' ? -1 : 1;
        const delta = event.key === 'ArrowRight' ? 8 : -8;
        const width = boundedWidth(header.getBoundingClientRect().width, minimums.get(key));
        const next = boundedWidth(width + side * delta, minimums.get(key));
        event.preventDefault();

        if (next === width)
            return;

        layout.widths = captureWidths();
        layout.widths[key] = next;
        show();
        save();
    });

    show();
}
