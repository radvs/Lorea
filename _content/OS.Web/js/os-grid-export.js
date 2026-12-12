import { wireReportFilters } from './os-grid-export-filters.js';
import { wireReportSorting } from './os-grid-export-sort.js';

const controllers = new WeakSet();
const formats = {
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv'
};
const normalized = value => String(value ?? '').trim().toLocaleLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
const cleanName = value => String(value ?? '').normalize().replace(/\p{Zs}+/gu, ' ').trim();
const nameKey = value => normalized(cleanName(value)).replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));
const invalidName = /[\p{Cc}\p{Cf}]/u;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const columnSettle = { duration: 155, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' };
const columnOffset = (x, y) => `translate3d(${x}px, ${y}px, 0)`;

async function request(url, payload, signal) {
    const options = { signal, credentials: 'same-origin', redirect: 'error' };
    if (payload !== undefined) {
        options.method = 'POST';
        options.headers = {
            'Content-Type': 'application/json',
            RequestVerificationToken: document.querySelector('meta[name="os-prefs"]')?.dataset.token ?? ''
        };
        options.body = JSON.stringify(payload);
    }

    const response = await fetch(url, options);
    if (!response.ok) {
        const detail = response.headers.get('Content-Type')?.includes('json') ? await response.json() : null;
        throw Object.assign(new Error('Export request failed.'), { field: detail?.field, code: detail?.code, status: response.status });
    }
    return response;
}

function busy(node, active) {
    if (active) {
        node.setAttribute('aria-busy', 'true');
        node.dataset.busy = 'true';
    } else {
        node.removeAttribute('aria-busy');
        delete node.dataset.busy;
    }
}

function element(tag, text, css) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (css) node.className = css;
    return node;
}

function message(node, text) {
    if (node) {
        node.textContent = text;
        node.hidden = !text;
    }
}

function saveFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    try {
        document.body.append(link);
        link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }
}

function wire(dialog) {
    if (controllers.has(dialog)) return;
    const find = selector => dialog.querySelector(selector);
    const all = selector => [...dialog.querySelectorAll(selector)];
    const configNode = find('[data-export-config]');
    if (!configNode) return;
    const config = JSON.parse(configNode.textContent);
    const { urls, canAll, current, strings } = config;
    const columns = new Map(config.columns.map(column => [column.key, column.title]));
    const text = (key, ...args) => (strings[key] ?? '').replace(/\{(\d+)\}/g, (_, index) => args[index] ?? '');
    const number = new Intl.NumberFormat(document.documentElement.lang || undefined);
    const n = value => number.format(value);
    const set = (selector, value) => { const node = find(selector); if (node) node.textContent = value; };
    const form = find('[data-editor]');
    const quick = find('[data-view="quick"]');
    const picker = find('[data-export-report-picker]') ?? find('[data-report]')?.closest('[data-os-dropdown]');
    const reportInput = picker?.querySelector('[data-os-dropdown-input]') ?? find('[data-report]');
    const listbox = picker?.querySelector('[role="listbox"]');
    const reportPopover = picker?.querySelector('[popover]');
    const optionTemplate = listbox?.querySelector('[data-os-dropdown-option]')?.cloneNode(true);
    const reportTrigger = picker?.querySelector('.os-dropdown-trigger') ?? reportInput;
    const download = find('[data-download]');
    const print = find('[data-print]');
    const printForm = find('[data-report-print]');
    const deleteButton = find('[data-delete-report]');
    const deleteDialog = find('[data-export-delete-dialog]');
    const deleteConfirm = deleteDialog?.querySelector('[data-delete-confirm]');
    const deleteDismiss = deleteDialog ? [...deleteDialog.querySelectorAll('[data-os-dialog-close]')] : [];
    const deleteError = deleteDialog?.querySelector('[data-delete-error]');
    const deleteLabel = deleteConfirm?.querySelector('[data-delete-confirm-label]');
    const discardDialog = find('[data-export-discard-dialog]');
    const discardConfirm = discardDialog?.querySelector('[data-discard-confirm]');
    const sourceClose = find('.os-dialog-head [data-os-dialog-close]');
    const save = find('[data-save]');
    const name = find('[data-name]');
    const orderList = find('[data-column-order]');
    const orderStage = orderList.parentElement;
    const orderScroller = orderList.closest('.demo-export-edit-content');
    const orderTemplate = find('template[data-export-order-controls]');
    const status = find('[data-export-status]');
    const filterRows = find('[data-filter-preview-rows]');
    const filterTable = find('[data-filter-preview-table]');
    const filterPriceHead = filterTable.querySelector('[data-filter-preview-price]');
    const sortTable = find('[data-sort-preview-table]');
    const gridKey = config.gridKey;
    if (!form || !reportInput || !download || !save) return;
    controllers.add(dialog);

    let reports = [];
    let selected = 'current';
    let format = 'xlsx';
    let draft;
    let initialDraft;
    let discardRequest;
    let preview;
    let pane = 'columns';
    let deleteTarget;
    let previewTimer, previewRequest, listRequest, actionRequest, drag;
    const conditions = wireReportFilters(dialog, config, text, n, delay => {
        if (draft.scope === 'all' && conditions.forPreview().length) draft.scope = 'filtered';
        showError('filter', '');
        schedulePreview(delay);
    });
    const sorting = wireReportSorting(dialog, config, text, n, () => {
        showError('sort', '');
        schedulePreview();
    });

    function visibleKeys() {
        const grid = [...document.querySelectorAll('[data-os-grid-key]')].find(node => node.dataset.osGridKey === gridKey);
        const headers = grid?.querySelectorAll('thead th[data-os-grid-column]:not([hidden])') ?? [];
        const keys = [...headers].filter(header => getComputedStyle(header).display !== 'none')
            .map(header => header.dataset.osGridColumn).filter(key => columns.has(key));
        return keys.length ? keys : current.visibleColumns ?? [...columns.keys()];
    }

    function builtIn(id) {
        const filters = id === 'all' ? {} : (current.filters ?? {});
        return {
            id, name: text(id === 'all' ? 'all' : 'current'), scope: id === 'all' || (canAll && !Object.values(filters).some(values => values.length)) ? 'all' : 'filtered',
            filters, columnKeys: visibleKeys(), rowIds: []
        };
    }

    function chosen() {
        return reports.find(report => report.id === selected) ?? builtIn(selected);
    }

    function syncDeleteButton() {
        if (deleteButton) deleteButton.disabled = !!actionRequest || !urls.remove || !reports.some(report => report.id === selected);
    }

    function payload(report) {
        const { id, ...fields } = report;
        return id && id !== 'current' && id !== 'all' ? report : fields;
    }

    function exportRequest(report, options) {
        return {
            report: payload(report), ...options,
            ...(report.id === 'current' && current.sort ? { sort: current.sort, descending: current.descending } : {})
        };
    }

    function renderReports() {
        const options = [builtIn('current'), ...(canAll ? [builtIn('all')] : []), ...reports];
        if (!options.some(report => report.id === selected)) selected = 'current';
        if (listbox && optionTemplate) {
            const active = document.activeElement;
            const focusedId = reportPopover?.matches(':popover-open') && listbox.contains(active)
                ? active.closest('[data-os-dropdown-option]')?.dataset.value : undefined;
            listbox.replaceChildren(...options.map(report => {
                const option = optionTemplate.cloneNode(true);
                option.dataset.value = report.id;
                option.disabled = false;
                option.setAttribute('aria-selected', String(report.id === selected));
                option.querySelector('.os-dropdown-option-text').textContent = report.name;
                return option;
            }));
            const label = picker.querySelector('[data-os-dropdown-value]');
            label.textContent = options.find(report => report.id === selected).name;
            delete label.dataset.empty;
            if (focusedId) {
                const nextId = options.some(report => report.id === focusedId) ? focusedId : selected;
                [...listbox.children].find(option => option.dataset.value === nextId)?.focus({ preventScroll: true });
            }
        } else {
            reportInput.replaceChildren(...options.map(report => {
                const option = element('option', report.name);
                option.value = report.id;
                return option;
            }));
        }
        reportInput.value = selected;
        syncDeleteButton();
    }

    function renderQuick() {
        const report = chosen();
        const terms = report.scope === 'all' ? [] : [
            ...Object.entries(report.filters).filter(([, values]) => values.length)
                .map(([key, values]) => conditions.inheritedLabel(key, values)),
            ...conditions.labels(report)
        ];
        set('[data-report-scope]', text(report.scope === 'filtered' && !terms.length ? 'all' : report.scope));
        const columnNames = report.columnKeys.map(key => columns.get(key)).filter(Boolean);
        find('[data-report-detail]').replaceChildren(...[
            ['columns', 'columnLabel', columnNames], ['filters', 'filterLabel', terms],
            ['sort', 'sortLabel', sorting.labels(report)]
        ].filter(([, , values]) => values.length).map(([section, label, values]) => {
            const line = element('div', undefined, 'demo-export-detail-line');
            const heading = element('span', text(label), 'demo-export-detail-label');
            const icon = find(`[data-edit-pane="${section}"] .os-icon`);
            if (icon) heading.prepend(icon.cloneNode(true));
            const details = element('span', undefined, 'demo-export-detail-values');
            details.append(...values.map(value => {
                const entry = element('span');
                entry.append(element('bdi', value));
                return entry;
            }));
            line.append(heading, details);
            return line;
        }));
        for (const button of all('[data-edit], [data-edit-pane]')) button.disabled = false;
        syncDeleteButton();
        setDownloadLabel();
    }

    function renderInheritedFilters() {
        const container = find('[data-inherited-filters]');
        if (!container) return;
        const inherited = Object.entries(draft.filters).filter(([, values]) => values.length);
        container.hidden = inherited.length === 0;
        container.replaceChildren(element('span', text('inheritedFilters'), 'demo-export-detail-label'), ...inherited.map(([key, values]) => {
            const caption = conditions.inheritedLabel(key, values);
            const chip = element('button', undefined, 'demo-export-chip');
            chip.type = 'button';
            chip.dataset.removeFilter = key;
            chip.setAttribute('aria-label', text('removeInheritedFilter', caption));
            chip.append(element('bdi', caption), element('span', '×'));
            chip.lastChild.setAttribute('aria-hidden', 'true');
            return chip;
        }));
    }

    function setDownloadLabel() {
        set('[data-download-label]', text(format === 'csv' ? 'downloadCsv' : 'downloadXlsx'));
    }

    function setOutputEnabled(enabled) {
        download.disabled = !enabled;
        if (print) print.disabled = !enabled;
    }

    function counts(rows, keys) {
        return [rows === undefined ? undefined : text('rowCount', n(rows)), text('columnCount', n(keys.length))]
            .filter(Boolean).join(' · ');
    }

    function closePickers() {
        conditions.closePopover();
        for (const node of all(':popover-open')) node.hidePopover();
        for (const node of all('details[open]')) node.open = false;
    }

    function draftSnapshot() {
        return JSON.stringify({ ...draft, name: name.value });
    }

    function canLeaveEditor(leave) {
        if (!draft) return true;
        if (save.hasAttribute('data-busy')) return false;
        if (!discardDialog || draftSnapshot() === initialDraft) return true;
        if (!discardDialog.open) {
            const focus = document.activeElement;
            closePickers();
            discardRequest = { leave, focus };
            discardDialog.showModal();
        }
        return false;
    }

    function showEditor(report, target = 'columns', create = false) {
        closePickers();
        message(status, '');
        draft = structuredClone(report);
        if (draft.scope === 'all' && !canAll) draft.scope = 'filtered';
        if (create || draft.id === 'current' || draft.id === 'all') {
            draft.id = null;
            draft.name = '';
        }
        name.value = draft.name;
        find('[data-column-search]').value = '';
        conditions.load(draft);
        sorting.load(draft);
        initialDraft = draftSnapshot();
        clearErrors();
        dialog.dataset.viewChanged = 'true';
        quick.hidden = true;
        form.hidden = false;
        setTitle(draft.id ? 'editTitle' : 'newTitle');
        tab(target, false);
        renderColumns();
        renderInheritedFilters();
        clearEditorPreviews();
        schedulePreview();
        if (create) name.focus();
        else if (target === 'filters') conditions.focus();
        else if (target === 'sort') sorting.focus();
        else find('[data-column-search]')?.focus();
    }

    function showQuick() {
        closePickers();
        clearOrderDrag();
        draft = undefined;
        initialDraft = undefined;
        form.hidden = true;
        quick.hidden = false;
        dialog.dataset.viewChanged = 'true';
        setTitle('title');
        renderReports();
        renderQuick();
        schedulePreview();
        reportTrigger?.focus();
    }

    function setTitle(key) {
        const heading = find('[data-dialog-title], .os-dialog-title');
        if (heading) heading.textContent = text(key);
    }

    function tab(next, animate = true) {
        closePickers();
        const previous = pane;
        if (previous !== next && drag) renderColumns();
        pane = next;
        for (const button of all('[data-tab]')) button.setAttribute('aria-pressed', String(button.dataset.tab === next));
        for (const part of all('[data-pane]')) part.hidden = part.dataset.pane !== next;
        if (animate && previous !== next && !motion.matches) {
            find('[data-pane="' + next + '"]')?.animate([{ opacity: 0.6, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], 160);
        }
    }

    function clearErrors() {
        for (const field of [name, find('[data-column-search]')]) field?.removeAttribute('aria-invalid');
        for (const selector of ['name', 'filter', 'column', 'sort', 'editor']) message(find('[data-' + selector + '-error]'), '');
    }

    function showError(field, value, focus = false) {
        const paneFor = { filter: 'filters', column: 'columns', sort: 'sort' };
        const control = field === 'name' ? name
            : field === 'column' ? find('[data-column-search]') : null;
        message(find('[data-' + field + '-error]'), value);
        if (value) control?.setAttribute('aria-invalid', 'true');
        else control?.removeAttribute('aria-invalid');
        if (focus) {
            if (paneFor[field]) tab(paneFor[field]);
            if (field === 'filter') conditions.focus(true);
            else if (field === 'sort') sorting.focus();
            else control?.focus();
        }
    }

    function validate() {
        clearErrors();
        conditions.revealErrors();
        const title = cleanName(name.value);
        const failures = [
            ['name', !title ? text('requiredName')
                : title.length > 60 || invalidName.test(title.replace(/[\u200c\u200d]/g, '')) || !title.replace(/[\s\u200c\u200d]/g, '')
                    ? text('invalidName')
                    : reports.some(report => report.id !== draft.id && nameKey(report.name) === nameKey(title)) ? text('duplicateName') : ''],
            ['filter', conditions.hasErrors() ? text('conditionRequired') : ''],
            ['editor', draft.scope === 'selected' && draft.rowIds.length === 0 ? text('requiredRows') : ''],
            ['column', draft.columnKeys.length === 0 ? text('requiredColumns') : '']
        ].filter(([, value]) => value);
        failures.forEach(([field, value], i) => showError(field, value, i === 0));
        return failures.length === 0;
    }

    function schedulePreview(delay = 0) {
        clearTimeout(previewTimer);
        previewRequest?.abort();
        preview = undefined;
        const report = draft ?? chosen();
        const previewConditions = draft && conditions.forPreview();
        const count = find(draft ? '[data-edit-count]' : '[data-quick-count]');
        const editorError = find('[data-editor-error]');
        if (editorError.textContent === text('failedPreview')) message(editorError, '');
        busy(count, true);
        count.textContent = text('checking');
        if (draft) {
            busy(filterTable, true);
            busy(sortTable, true);
            set('[data-filter-count]', text('checking'));
            set('[data-sort-preview-count]', text('checking'));
            const incomplete = previewConditions.length !== draft.conditions.length;
            find('[data-filter-incomplete]').hidden = !incomplete;
            find('[data-sort-preview-incomplete]').hidden = !incomplete;
        }
        if (!draft) {
            setOutputEnabled(false);
            message(find('[data-quick-empty]'), '');
            if (report.scope === 'all' && !canAll) {
                message(find('[data-quick-empty]'), text('notAllowed'));
                finishPreview();
                return;
            }
        }
        previewTimer = setTimeout(async () => {
            const controller = new AbortController();
            previewRequest = controller;
            try {
                const previewReport = previewConditions ? { ...report, conditions: previewConditions } : report;
                const response = await request(urls.preview, exportRequest(previewReport, { resultRowsOnly: true }), controller.signal);
                const result = await response.json();
                if (!controller.signal.aborted) {
                    preview = result;
                    if (draft) {
                        renderFilterPreview(result, previewReport);
                        sorting.renderPreview(result.rows, draft);
                        set('[data-sort-preview-count]', text('rowCount', n(result.rowCount)));
                        find('[data-sort-preview-empty]').hidden = result.rows.length > 0;
                    } else {
                        setOutputEnabled(result.canDownload && !actionRequest);
                        message(find('[data-quick-empty]'), result.canDownload ? '' : text(result.rowCount ? 'notAllowed' : 'emptyQuick'));
                    }
                }
            } catch {
                if (!controller.signal.aborted) {
                    if (draft) clearEditorPreviews();
                    message(find(draft ? '[data-editor-error]' : '[data-quick-empty]'), text('failedPreview'));
                }
            } finally {
                if (previewRequest === controller && !controller.signal.aborted) finishPreview();
            }
        }, delay);
    }

    function clearEditorPreviews() {
        filterRows.replaceChildren();
        filterTable.hidden = true;
        find('[data-filter-empty]').hidden = true;
        find('[data-filter-sample-count]').hidden = true;
        set('[data-filter-count]', '');
        sorting.renderPreview([], draft);
        find('[data-sort-preview-empty]').hidden = true;
        set('[data-sort-preview-count]', '');
    }

    function finishPreview() {
        busy(find(draft ? '[data-edit-count]' : '[data-quick-count]'), false);
        busy(filterTable, false);
        busy(sortTable, false);
        updateCount();
    }

    function renderFilterPreview(result, report) {
        const count = result.rowCount;
        const sample = result.rows.slice(0, 4);
        const showPrice = filterPriceHead !== null && report.scope !== 'all' &&
            (report.conditions.some(rule => rule.column === 'price') ||
                Object.entries(report.filters).some(([key, values]) => values.length && /^f\.price\.(atleast|atmost)$/i.test(key)));
        if (filterPriceHead) filterPriceHead.hidden = !showPrice;
        filterTable.toggleAttribute('data-filter-preview-has-price', showPrice);
        filterRows.replaceChildren(...sample.map(row => {
            const title = element('td');
            title.append(element('bdi', row.name));
            const updated = element('td');
            updated.dataset.filterPreviewUpdated = '';
            const date = element('bdi', row.updated);
            date.dir = 'ltr';
            updated.append(date);
            const status = element('td', row.status);
            status.dataset.filterPreviewStatus = '';
            status.dataset.active = String(row.statusActive);
            const item = element('tr');
            item.append(title, element('td', row.category), element('td', n(row.stock)));
            if (showPrice) {
                const price = element('td');
                price.dataset.filterPreviewPrice = '';
                price.append(element('bdi', row.priceText ?? n(row.price)));
                item.append(price);
            }
            item.append(updated, status);
            return item;
        }));
        set('[data-filter-count]', text('rowCount', n(count)));
        filterTable.hidden = !sample.length;
        find('[data-filter-empty]').hidden = sample.length > 0;
        const sampleCount = find('[data-filter-sample-count]');
        sampleCount.hidden = !sample.length || sample.length >= count;
        sampleCount.textContent = sampleCount.hidden ? '' : text('filterSampleCount', n(sample.length), n(count));
    }

    function updateCount() {
        const target = draft ? '[data-edit-count]' : '[data-quick-count]';
        if (find(target).hasAttribute('aria-busy')) return;
        set(target, counts(preview?.rowCount, (draft ?? chosen()).columnKeys));
    }

    function renderColumns(focusKey, movement) {
        clearOrderDrag();
        const query = normalized(find('[data-column-search]').value);
        const chosenKeys = new Set(draft.columnKeys);
        const options = find('[data-column-options]');
        const matches = [...columns].filter(([key, title]) => normalized(title).includes(query) || key.includes(query));
        options.replaceChildren(...matches.map(([key, title]) => {
            const label = element('label', undefined, 'demo-export-check-row');
            const checkbox = element('input');
            checkbox.type = 'checkbox';
            checkbox.dataset.reportColumn = key;
            checkbox.checked = chosenKeys.has(key);
            label.append(checkbox, element('span', title));
            return label;
        }));
        if (!matches.length) options.append(element('p', text('emptyColumns')));
        orderList.replaceChildren(...draft.columnKeys.map((key, index) => {
            const row = element('li', undefined, 'demo-export-order-item');
            row.dataset.reportOrderItem = key;
            row.append(element('span', columns.get(key) ?? key));
            const buttons = element('div', undefined, 'demo-export-order-buttons');
            if (orderTemplate) buttons.append(orderTemplate.content.cloneNode(true));
            else {
                const grip = element('button', '⠿', 'os-icon-btn');
                grip.type = 'button';
                grip.dataset.reportGrip = '';
                buttons.append(grip);
                for (const direction of [-1, 1]) {
                    const button = element('button', direction === -1 ? '↑' : '↓', 'os-icon-btn');
                    button.type = 'button';
                    button.dataset.reportMove = String(direction);
                    buttons.append(button);
                }
            }
            const grip = buttons.querySelector('[data-report-grip]');
            grip?.setAttribute('aria-label', text('moveColumn', columns.get(key)));
            for (const button of buttons.querySelectorAll('[data-report-move]')) {
                const step = Number(button.dataset.reportMove);
                button.disabled = index + step < 0 || index + step >= draft.columnKeys.length;
                button.setAttribute('aria-label', text(step < 0 ? 'moveUp' : 'moveDown', columns.get(key)));
            }
            row.append(buttons);
            return row;
        }));
        if (focusKey) {
            const row = [...orderList.children].find(item => item.dataset.reportOrderItem === focusKey);
            const control = movement ? row?.querySelector('[data-report-move="' + movement + '"]:not(:disabled)') ?? row?.querySelector('[data-report-grip]')
                : options.querySelector('[data-report-column="' + CSS.escape(focusKey) + '"]');
            control?.focus({ preventScroll: true });
        }
        updateCount();
    }

    function reorderColumn(key, index) {
        const keys = draft.columnKeys;
        const from = keys.indexOf(key);
        if (from < 0 || index < 0 || index >= keys.length || index === from) return false;
        keys.splice(from, 1);
        keys.splice(index, 0, key);
        return true;
    }

    function moveColumn(key, index, movement) {
        if (drag || !reorderColumn(key, index)) return;
        const positions = new Map([...orderList.children].map(row => [row.dataset.reportOrderItem, row.getBoundingClientRect().top]));
        renderColumns(key, movement);
        if (!motion.matches) for (const row of orderList.children) {
            const offset = positions.get(row.dataset.reportOrderItem) - row.getBoundingClientRect().top;
            if (offset) row.animate([{ transform: 'translateY(' + offset + 'px)' }, { transform: 'none' }], { duration: 170, easing: 'ease-out' });
        }
    }

    orderList.addEventListener('pointerdown', event => {
        const grip = event.target.closest('[data-report-grip]');
        if (!grip || drag || !event.isPrimary || event.button !== 0 || actionRequest) return;
        const row = grip.closest('[data-report-order-item]');
        const offset = event.clientY - row.getBoundingClientRect().top;
        grip.setPointerCapture(event.pointerId);
        drag = { grip, row, id: event.pointerId, startX: event.clientX, startY: event.clientY, offset };
    });

    function liftColumn(state) {
        const origin = orderStage.getBoundingClientRect().top;
        const slots = [...orderList.children].map(row => {
            row.getAnimations().forEach(animation => animation.cancel());
            const box = row.getBoundingClientRect();
            return { row, top: box.top - origin, height: box.height };
        });
        const from = slots.findIndex(slot => slot.row === state.row);
        const source = slots[from];
        const gapSize = slots.length > 1 ? slots[1].top - slots[0].top - slots[0].height : 0;
        const gap = element('div');
        gap.dataset.reportOrderGap = '';
        gap.hidden = true;
        const ghost = element('div', undefined, state.row.className);
        ghost.dataset.reportOrderGhost = '';
        ghost.inert = true;
        ghost.append(...state.row.cloneNode(true).children);
        ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        for (const overlay of [gap, ghost]) {
            overlay.setAttribute('aria-hidden', 'true');
            overlay.style.blockSize = source.height + 'px';
        }
        orderStage.append(gap, ghost);
        state.row.dataset.reportOrderSource = '';
        orderStage.dataset.reportOrderActive = '';
        state.preview = { slots, from, source, span: source.height + gapSize, gap, ghost };
    }

    function updateOrderMarker(state, index) {
        if (index === state.index) return;
        state.index = index;
        const { slots, from, source, span, gap } = state.preview;
        const to = index < 0 ? from : index;
        slots.forEach(({ row }, position) => {
            const shift = from < position && position <= to ? -span : to <= position && position < from ? span : 0;
            row.style.transform = columnOffset(0, shift);
        });
        const slot = slots[to];
        state.destination = to > from ? slot.top + slot.height - source.height : slot.top;
        gap.style.transform = columnOffset(0, state.destination);
        gap.hidden = index < 0;
    }

    function positionColumn(state) {
        const bounds = orderStage.getBoundingClientRect();
        const { slots, from, source, ghost } = state.preview;
        const ghostTop = state.y - bounds.top - state.offset;
        const limit = slots.at(-1).top + slots.at(-1).height - source.height;
        const xOffset = Math.max(-10, Math.min(10, state.x - state.startX));
        ghost.style.transform = columnOffset(xOffset, Math.max(slots[0].top, Math.min(limit, ghostTop)));

        const viewport = orderScroller.getBoundingClientRect();
        const viewportTop = viewport.top + orderScroller.clientTop;
        const top = Math.max(bounds.top, viewportTop);
        const bottom = Math.min(bounds.bottom, viewportTop + orderScroller.clientHeight);
        if (state.x < bounds.left || state.x > bounds.right || state.y < top || state.y > bottom) {
            updateOrderMarker(state, -1);
            return 0;
        }

        // The gaps use the original row positions, even while the neighboring rows are moving.
        const center = ghostTop + source.height / 2;
        const before = slots.findIndex((slot, index) => index !== from && center < slot.top + slot.height / 2);
        updateOrderMarker(state, before < 0 ? slots.length - 1 : before - Number(before > from));

        const edge = Math.min(20, (bottom - top) / 3);
        if (state.y < top + edge && orderScroller.scrollTop > 0) return -Math.ceil((top + edge - state.y) / 2);
        if (state.y > bottom - edge && orderScroller.scrollTop < orderScroller.scrollHeight - orderScroller.clientHeight)
            return Math.ceil((state.y - bottom + edge) / 2);
        return 0;
    }

    function scrollOrder(state, step) {
        if (!step || state.frame) return;
        state.frame = requestAnimationFrame(() => {
            state.frame = 0;
            if (drag !== state || state.settling || !orderStage.isConnected) return;
            const before = orderScroller.scrollTop;
            orderScroller.scrollTop += positionColumn(state);
            if (before !== orderScroller.scrollTop) scrollOrder(state, positionColumn(state));
        });
    }

    orderList.addEventListener('pointermove', event => {
        const state = drag;
        if (!state || state.id !== event.pointerId || state.settling) return;
        if (!state.preview) {
            if (Math.abs(event.clientY - state.startY) < 4) return;
            liftColumn(state);
        }
        state.x = event.clientX;
        state.y = event.clientY;
        scrollOrder(state, positionColumn(state));
    });

    function clearOrderDrag() {
        const state = drag;
        drag = undefined;
        if (!state) return;
        if (state.frame) cancelAnimationFrame(state.frame);
        state.animation?.cancel();
        if (state.preview) {
            delete orderStage.dataset.reportOrderActive;
            delete state.row.dataset.reportOrderSource;
            for (const { row } of state.preview.slots) row.style.removeProperty('transform');
            state.preview.gap.remove();
            state.preview.ghost.remove();
        }
        if (state.grip.hasPointerCapture(state.id)) state.grip.releasePointerCapture(state.id);
    }

    function focusOrderGrip(key) {
        orderList.querySelector(`[data-report-order-item="${CSS.escape(key)}"] [data-report-grip]`)?.focus({ preventScroll: true });
    }

    async function dropColumn(event) {
        const state = drag;
        if (!state || state.id !== event.pointerId || state.settling) return;
        if (!state.preview) { clearOrderDrag(); return; }
        state.x = event.clientX;
        state.y = event.clientY;
        positionColumn(state);
        state.settling = true;
        const key = state.row.dataset.reportOrderItem;
        const moved = reorderColumn(key, state.index);
        const { ghost } = state.preview;
        if (!motion.matches) {
            state.animation = ghost.animate([{ transform: ghost.style.transform }, { transform: columnOffset(0, state.destination) }], columnSettle);
            await state.animation.finished.catch(() => {});
        }
        if (drag !== state) return;
        clearOrderDrag();
        if (moved) {
            renderColumns();
            focusOrderGrip(key);
        }
    }

    orderList.addEventListener('pointerup', dropColumn);
    for (const eventName of ['pointercancel', 'lostpointercapture']) orderList.addEventListener(eventName, event => {
        if (drag?.id === event.pointerId && !drag.settling) clearOrderDrag();
    });
    orderList.addEventListener('keydown', event => {
        if (drag && event.key === 'Escape') {
            const key = drag.row.dataset.reportOrderItem;
            event.preventDefault();
            event.stopPropagation();
            renderColumns();
            focusOrderGrip(key);
            return;
        }
        if (!event.target.matches('[data-report-grip]') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const key = event.target.closest('[data-report-order-item]').dataset.reportOrderItem;
        event.preventDefault();
        moveColumn(key, draft.columnKeys.indexOf(key) + (event.key === 'ArrowUp' ? -1 : 1), null);
        [...orderList.children].find(item => item.dataset.reportOrderItem === key)?.querySelector('[data-report-grip]')?.focus();
    });

    async function loadReports() {
        listRequest?.abort();
        const controller = listRequest = new AbortController();
        try {
            const result = await (await request(urls.list, undefined, controller.signal)).json();
            if (!controller.signal.aborted) {
                reports = result;
                renderReports();
            }
        } catch {
            if (!controller.signal.aborted) message(status, text('failedLoad'));
        }
    }

    async function saveReport() {
        if (actionRequest || dialog.dataset.closing || !draft || !validate()) return;
        const controller = actionRequest = new AbortController();
        busy(save, true);
        save.disabled = true;
        const closeWasDisabled = sourceClose?.disabled;
        if (sourceClose) sourceClose.disabled = true;
        for (const part of all('.demo-export-edit-head, .demo-export-edit-content')) part.inert = true;
        const cancel = find('[data-cancel]');
        cancel.disabled = true;
        set('[data-save-label]', text('saving'));
        try {
            const saved = await (await request(urls.save, { report: payload({ ...draft, name: cleanName(name.value) }) }, controller.signal)).json();
            if (controller.signal.aborted) return;
            listRequest?.abort();
            const index = reports.findIndex(report => report.id === saved.id);
            if (index < 0) reports.push(saved);
            else reports[index] = saved;
            selected = saved.id;
            showQuick();
            message(status, text('saved'));
        } catch (error) {
            if (!controller.signal.aborted) {
                const nameError = { duplicate: 'duplicateName', required: 'requiredName', invalid: 'invalidName' };
                const fields = { name: ['name', nameError[error.code] ?? 'invalidName'], filters: ['filter', 'conditionInvalid'],
                    conditions: ['filter', 'conditionInvalid'],
                    rowIds: ['editor', 'requiredRows'], columnKeys: ['column', 'requiredColumns'],
                    sortLevels: ['sort', 'invalidSort'] };
                const [field, key] = fields[error.field] ?? ['editor', 'failedSave'];
                for (const part of all('.demo-export-edit-head, .demo-export-edit-content')) part.inert = false;
                showError(field, text(key), true);
            }
        } finally {
            if (actionRequest === controller) actionRequest = undefined;
            syncDeleteButton();
            for (const part of all('.demo-export-edit-head, .demo-export-edit-content')) part.inert = false;
            cancel.disabled = false;
            busy(save, false);
            save.disabled = false;
            if (sourceClose) sourceClose.disabled = closeWasDisabled;
            set('[data-save-label]', text('save'));
        }
    }

    function finishDeletion(report, notice) {
        listRequest?.abort();
        reports = reports.filter(item => item.id !== report.id);
        selected = 'current';
        deleteDialog.close();
        showQuick();
        message(status, notice);
    }

    deleteConfirm?.addEventListener('click', async () => {
        const report = deleteTarget;
        if (actionRequest || !report || !urls.remove) return;

        const controller = actionRequest = new AbortController();
        message(deleteError, '');
        for (const button of [deleteConfirm, ...deleteDismiss]) button.disabled = true;
        deleteConfirm.setAttribute('aria-busy', 'true');
        deleteLabel.textContent = text('deletingReport');
        try {
            const result = await (await request(urls.remove, { id: report.id }, controller.signal)).json();
            if (controller.signal.aborted) return;
            if (result?.ok !== true) throw new Error('Invalid delete response.');
            finishDeletion(report, text('deletedReport', report.name));
        } catch (error) {
            if (!controller.signal.aborted) {
                if (error.status === 404 && error.code === 'notFound')
                    finishDeletion(report, text('reportUnavailable'));
                else
                    message(deleteError, text('deleteReportFailed'));
            }
        } finally {
            if (actionRequest === controller) actionRequest = undefined;
            for (const button of [deleteConfirm, ...deleteDismiss]) button.disabled = false;
            deleteConfirm.removeAttribute('aria-busy');
            deleteLabel.textContent = text('deleteReport');
            syncDeleteButton();
            if (deleteDialog.open && !controller.signal.aborted) {
                setOutputEnabled(preview?.canDownload);
                deleteConfirm.focus();
            }
        }
    });

    deleteDialog?.addEventListener('close', () => { deleteTarget = undefined; });
    deleteDialog?.addEventListener('cancel', event => { if (actionRequest) event.preventDefault(); });
    discardConfirm?.addEventListener('click', () => {
        const request = discardRequest;
        if (!draft || !request) return;
        discardRequest = undefined;
        discardDialog.close();
        if (request.leave === 'quick') showQuick();
        else {
            initialDraft = draftSnapshot();
            sourceClose?.click();
        }
    });
    discardDialog?.addEventListener('close', () => {
        if (discardDialog.open) return;
        const request = discardRequest;
        discardRequest = undefined;
        if (!draft || !request) return;
        const target = request.focus;
        (dialog.contains(target) && target.isConnected ? target : name).focus({ preventScroll: true });
    });

    async function downloadReport() {
        if (actionRequest || !preview?.canDownload) return;
        const controller = actionRequest = new AbortController();
        const fileFormat = format;
        busy(download, true);
        setOutputEnabled(false);
        reportTrigger.disabled = true;
        syncDeleteButton();
        for (const field of all('[data-format], [data-new], [data-edit], [data-edit-pane]')) field.disabled = true;
        set('[data-download-label]', text('preparing'));
        message(status, '');
        try {
            const response = await request(urls.download, exportRequest(chosen(), { format: fileFormat }), controller.signal);
            if (response.headers.get('Content-Type')?.split(';', 1)[0] !== formats[fileFormat] ||
                !response.headers.get('Content-Disposition')?.startsWith('attachment')) throw new Error('Invalid file response.');
            const blob = await response.blob();
            if (!controller.signal.aborted) {
                saveFile(blob, (config.fileName ?? gridKey ?? 'export') + '.' + fileFormat);
                message(status, text('downloaded'));
            }
        } catch (error) {
            if (!controller.signal.aborted)
                message(status, text(fileFormat === 'xlsx' && error.status === 413 ? 'excelSizeLimit' : 'failedDownload'));
        } finally {
            if (actionRequest === controller) actionRequest = undefined;
            busy(download, false);
            reportTrigger.disabled = false;
            syncDeleteButton();
            for (const field of all('[data-format], [data-new], [data-edit], [data-edit-pane]')) field.disabled = false;
            setOutputEnabled(preview?.canDownload);
            setDownloadLabel();
        }
    }

    function openPrintPreview() {
        if (!preview?.canDownload || !printForm) return;
        const payload = printForm.elements.namedItem('payload');
        payload.value = JSON.stringify(exportRequest(chosen()));
        // Keep this form out of the grid's enhanced navigation so its target opens a separate preview.
        printForm.submit();
    }

    dialog.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button && button === deleteButton) {
            const report = reports.find(item => item.id === selected);
            if (actionRequest || !report || !deleteDialog || !urls.remove) {
                event.stopPropagation();
                return;
            }

            deleteTarget = report;
            closePickers();
            deleteDialog.querySelector('[data-delete-name]').textContent = report.name;
            message(deleteError, '');
            return;
        }
        if (!button || actionRequest) return;
        if (button.matches('[data-new]')) showEditor({ name: '', filters: {}, scope: 'filtered', columnKeys: visibleKeys(), rowIds: [] }, 'columns', true);
        else if (button.matches('[data-edit], [data-edit-pane]')) showEditor(chosen(), button.dataset.editPane ?? 'columns');
        else if (button.matches('[data-cancel]')) {
            if (canLeaveEditor('quick')) showQuick();
        }
        else if (button.matches('[data-tab]')) tab(button.dataset.tab);
        else if (button.matches('[data-remove-filter]')) {
            delete draft.filters[button.dataset.removeFilter];
            renderInheritedFilters();
            const remaining = find('[data-remove-filter]');
            if (remaining) remaining.focus();
            else conditions.focus();
            schedulePreview();
        } else if (button.matches('[data-report-move]')) {
            const key = button.closest('[data-report-order-item]').dataset.reportOrderItem;
            const step = Number(button.dataset.reportMove);
            moveColumn(key, draft.columnKeys.indexOf(key) + step, step);
        } else if (button.matches('[data-use-visible], [data-all-columns], [data-clear-columns]')) {
            draft.columnKeys = button.hasAttribute('data-use-visible') ? visibleKeys()
                : button.hasAttribute('data-all-columns') ? [...columns.keys()] : [];
            renderColumns();
            showError('column', '');
        } else if (button === download) downloadReport();
        else if (button === print) openPrintPreview();
    });
    dialog.addEventListener('input', event => {
        const field = event.target;
        if (!draft || actionRequest) return;
        if (field.matches('[data-column-search]')) renderColumns();
        else if (field === name) showError('name', '');
    });
    dialog.addEventListener('change', event => {
        const field = event.target;
        if (actionRequest) return;
        if (field === reportInput) {
            selected = field.value;
            for (const option of listbox?.children ?? [])
                option.setAttribute('aria-selected', String(option.dataset.value === selected));
            message(status, '');
            renderQuick();
            schedulePreview();
        } else if (field.matches('[data-format]')) {
            format = field.value;
            message(status, '');
            setDownloadLabel();
        } else if (draft && field.matches('[data-report-column]')) {
            const key = field.dataset.reportColumn;
            draft.columnKeys = field.checked ? [...draft.columnKeys, key] : draft.columnKeys.filter(value => value !== key);
            showError('column', '');
            renderColumns(key);
        }
    });
    dialog.addEventListener('keydown', event => {
        const field = event.target;
        if (event.key === 'Enter' && !event.isComposing && draft && field !== name && form.contains(field) &&
            field.matches('input:not([type]), input[type="text"], input[type="search"], input[type="number"]')) {
            event.preventDefault();
            return;
        }
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        let trigger = conditions.closePopover();
        if (!trigger && reportPopover?.matches(':popover-open')) {
            reportPopover.hidePopover();
            trigger = reportTrigger;
        }
        if (!trigger) return;
        event.preventDefault();
        event.stopPropagation();
        trigger.focus({ preventScroll: true });
    });
    form.addEventListener('submit', event => {
        event.preventDefault();
        saveReport();
    });
    for (const eventType of ['os-dialog-close-request', 'cancel']) {
        dialog.addEventListener(eventType, event => {
            if (event.target === dialog && !canLeaveEditor('close')) event.preventDefault();
        });
    }
    dialog.addEventListener('beforetoggle', event => {
        if (event.newState !== 'open') return;
        form.hidden = true;
        quick.hidden = false;
        renderReports();
        renderQuick();
        schedulePreview();
        loadReports();
    });
    dialog.addEventListener('close', () => {
        clearTimeout(previewTimer);
        previewRequest?.abort();
        listRequest?.abort();
        actionRequest?.abort();
        clearOrderDrag();
        closePickers();
        discardRequest = undefined;
        if (discardDialog?.open) discardDialog.close();
        draft = undefined;
        initialDraft = undefined;
        delete dialog.dataset.viewChanged;
        setTitle('title');
    });
}

document.addEventListener('click', event => {
    const opener = event.target.closest?.('[data-os-dialog-open]');
    const dialog = opener && document.getElementById(opener.dataset.osDialogOpen);
    if (dialog) wire(dialog);
}, true);

document.addEventListener('keydown', event => {
    // Let the browser cancel the confirmation on top of the contained export dialog.
    if (event.key === 'Escape' && document.querySelector('[data-export-delete-dialog]:modal, [data-export-discard-dialog]:modal'))
        event.stopPropagation();
}, true);
