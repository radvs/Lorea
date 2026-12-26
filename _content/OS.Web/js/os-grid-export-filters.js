import { wireGridCalendar } from './os-grid-date.js';
import { clampToView, placeBelowOrAbove, MARGIN } from './os-place.js';

const numericOperators = ['equals', 'greater', 'less', 'between', 'atLeast', 'atMost'];
const operators = {
    text: ['contains', 'equals', 'startsWith'],
    integer: numericOperators,
    decimal: numericOperators,
    date: ['on', 'before', 'after', 'between', 'onOrAfter', 'onOrBefore'],
    choice: ['oneOf', 'noneOf'],
    boolean: ['is']
};
const limit = 24;
const capitalized = value => value.charAt(0).toUpperCase() + value.slice(1);
const dateTime = value => Date.parse(`${value}T00:00:00Z`);
const isoDate = value => new Date(value).toISOString().slice(0, 10);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(dateTime(value)) && isoDate(dateTime(value)) === value;
const numeric = type => type === 'integer' || type === 'decimal';
const upperBounds = new Set(['less', 'atMost', 'before', 'onOrBefore']);
const latinDigits = value => value.replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));

function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label !== undefined) element.textContent = label;
    if (className) element.className = className;
    return element;
}

function normalizeValue(value, type) {
    const trimmed = value.trim();
    if (!numeric(type)) return trimmed;
    const number = latinDigits(trimmed).replace(/\u066b/g, '.');
    if (type !== 'decimal') return number;
    if (number === '.') return '';
    if (number.startsWith('.')) return '0' + number;
    return number.endsWith('.') ? number.slice(0, -1) : number;
}

function wireNumericInput(input, type, change) {
    const pattern = type === 'integer' ? /^[0-9۰-۹٠-٩]*$/ : /^[0-9۰-۹٠-٩]*(?:[.٫][0-9۰-۹٠-٩]*)?$/;
    let previous = input.value;
    let selection = [0, 0];

    input.addEventListener('beforeinput', event => {
        selection = [input.selectionStart, input.selectionEnd];
        const inserted = event.data ?? event.dataTransfer?.getData('text/plain');
        if (event.isComposing || !event.inputType?.startsWith('insert') || inserted == null) return;

        const [start, end] = selection;
        const next = input.value.slice(0, start) + inserted + input.value.slice(end);
        if (!pattern.test(next)) event.preventDefault();
    });

    function accept() {
        if (!pattern.test(input.value)) {
            input.value = previous;
            input.setSelectionRange(...selection);
        } else if (input.value !== previous) {
            previous = input.value;
            change();
        }
    }

    input.addEventListener('input', event => {
        if (!event.isComposing) accept();
    });
    input.addEventListener('compositionend', accept);
}

export function wireReportFilters(dialog, config, text, number, onChange) {
    const list = dialog.querySelector('[data-report-conditions]');
    const add = dialog.querySelector('[data-add-condition]');
    if (!list || !add) return null;

    const empty = dialog.querySelector('[data-empty-conditions]');
    const calendarTemplate = dialog.querySelector('template[data-report-calendar]');
    const calendarIcon = dialog.querySelector('template[data-report-calendar-icon]');
    const choiceIcon = dialog.querySelector('template[data-report-choice-icon]');
    const removeTemplate = dialog.querySelector('template[data-report-condition-remove]');
    const scroller = list.closest('.demo-export-edit-content');
    const preview = dialog.querySelector('[data-pane="filters"] .demo-export-filter-preview');
    const columns = new Map(config.filterColumns.map(column => [column.key, column]));
    const legacyColumns = new Map(config.filterColumns.map(column => [column.field.toLowerCase(), column]));
    const formatDate = options => new Intl.DateTimeFormat(config.calendar.locale, {
        calendar: config.calendar.name, timeZone: 'UTC', ...options
    });
    const dateFormat = formatDate({ dateStyle: 'medium' });
    const compactDate = formatDate({ year: 'numeric', month: '2-digit', day: '2-digit' });
    const spokenDate = formatDate({ dateStyle: 'long' });
    const inheritedNumber = new Intl.NumberFormat(config.calendar.locale, { maximumFractionDigits: 28 });
    const ungroupedDigit = new Intl.NumberFormat(config.calendar.locale, { useGrouping: false });
    const booleanChoices = ['true', 'false'].map(value => ({ value, label: text('condition' + capitalized(value)) }));
    const choiceNames = new Intl.ListFormat(config.calendar.locale, { style: 'short' });
    const choicesFor = column => column.type === 'boolean' ? booleanChoices : column.choices ?? [];
    const operatorLabel = operator => text('condition' + capitalized(operator));

    let rules;
    let nextId = 0;
    let activePopover;
    const rows = new Map();

    function errorFor(rule) {
        const column = columns.get(rule.column);
        const type = column?.type;
        if (!type || !operators[type].includes(rule.operator)) return 'conditionRequired';
        const values = rule.values;
        if (!values.length || values.includes('') || values.includes(undefined) || (rule.operator === 'between' && values.length !== 2))
            return 'conditionRequired';
        if (type !== 'choice' && values.length !== (rule.operator === 'between' ? 2 : 1)) return 'conditionInvalid';
        if (type === 'choice' || type === 'boolean') {
            const allowed = choicesFor(column);
            return values.some(value => !allowed.some(choice => choice.value === value)) ? 'conditionInvalid' : '';
        }
        if (numeric(type)) {
            const pattern = type === 'integer' ? /^\d+$/ : /^\d+(?:\.\d+)?$/;
            if (values.some(value => !pattern.test(value) || Number(value) > (type === 'integer' ? 2147483647 : 92233720368547758.07)))
                return 'conditionInvalid';
            if (type === 'decimal' && rule.operator === 'equals' && /\.\d{2}\d*[1-9]/.test(values[0])) return 'conditionInvalid';
        } else if (type === 'date' && values.some(value => !validDate(value))) {
            return 'conditionInvalid';
        }
        if (rule.operator === 'between' && (type === 'date' ? values[0] > values[1] : Number(values[0]) > Number(values[1])))
            return 'conditionReversed';
        return '';
    }

    function inheritedRule(key) {
        const [prefix, field, operation, extra] = key.toLowerCase().split('.');
        const column = prefix === 'f' && !extra && legacyColumns.get(field);
        if (!column) return null;

        const type = column.type;
        let operator;
        if (operation === 'search' && type === 'text') operator = 'contains';
        if (operation === 'equal') operator = type === 'choice' ? 'oneOf' : type === 'boolean' ? 'is' : type === 'date' ? 'on' : 'equals';
        if (operation === 'atleast') operator = type === 'date' ? 'onOrAfter' : 'atLeast';
        if (operation === 'atmost') operator = type === 'date' ? 'onOrBefore' : 'atMost';
        return operator ? { column, operator } : null;
    }

    function inheritedDate(value) {
        const date = value.trim();
        if (validDate(date)) return dateFormat.format(dateTime(date));

        // GridState normally provides ISO, but older stored reports can still contain an explicit Jalali date.
        const clean = latinDigits(date.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')).trim();
        const parts = /^j:(\d{4})([/\-])(\d{2})\2(\d{2})$/.exec(clean);
        if (!parts) return value;
        const [, year, , month, day] = parts;
        if (+month < 1 || +month > 12 || +day < 1 || +day > (+month <= 6 ? 31 : 30)) return value;

        const localized = `${year}/${month}/${day}`.replace(/\d/g, digit => ungroupedDigit.format(digit));
        if (config.calendar.name === 'persian') return localized;
        const calendarName = new Intl.DisplayNames(config.calendar.locale, { type: 'calendar' }).of('persian');
        return `${localized} (${calendarName})`;
    }

    function inheritedLabel(key, values) {
        const separator = ' · ';
        if (key.toLowerCase() === 'term') return [text('inheritedSearch'), values.join(separator)].filter(Boolean).join(' ');

        const inherited = inheritedRule(key);
        if (!inherited) return values.join(separator);
        const { column, operator } = inherited;
        const options = choicesFor(column);
        const formatted = values.map(value => {
            if (column.type === 'date') return inheritedDate(value);
            if (numeric(column.type)) {
                const normalized = normalizeValue(value, column.type);
                return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized) ? inheritedNumber.format(normalized) : value;
            }
            return options.find(option => option.value === value.trim())?.label ?? value;
        });
        return [column.title, operatorLabel(operator), formatted.join(separator)].filter(Boolean).join(' ');
    }

    function migrate(report) {
        const conditions = report.conditions ??= [];
        for (const [parameter, values] of Object.entries(report.filters)) {
            if (conditions.length >= limit) break;
            const inherited = inheritedRule(parameter);
            if (!inherited || !values.length) continue;
            const { column, operator } = inherited;
            // Legacy text equality is literal. The typed equals operator folds letter variants and case.
            if (column.type === 'text' && operator === 'equals') continue;
            const rule = { column: column.key, operator, values: values.map(value => normalizeValue(value, column.type)) };
            if (errorFor(rule)) continue;
            conditions.push(rule);
            delete report.filters[parameter];
        }
    }

    function field(label, control, bound = false) {
        const wrapper = node('label', undefined, 'demo-export-condition-field');
        wrapper.append(node('span', label, bound ? 'demo-export-condition-bound' : 'demo-export-condition-label'), control);
        return wrapper;
    }

    function select(options, selected, placeholder) {
        const input = node('select', undefined, 'os-field-box');
        if (placeholder) input.append(new Option(placeholder, '', false, !selected));
        input.append(...options.map(({ value, label }) => new Option(label, value, false, value === selected)));
        return input;
    }

    function updateError(rule, error, reveal) {
        const row = rows.get(rule);
        const hint = reveal && error ? text(error) : '';
        const label = row.querySelector('.demo-export-condition-error');
        if (label.textContent !== hint) label.textContent = hint;
        label.hidden = !hint;
        for (const control of row.querySelectorAll('[data-condition-value-control]')) {
            if (hint) control.setAttribute('aria-invalid', 'true');
            else control.removeAttribute('aria-invalid');
        }
    }

    function change(rule, reveal = false, delay = 0) {
        updateError(rule, errorFor(rule), reveal);
        onChange(delay);
    }

    function closePopover() {
        if (!activePopover) return null;
        const { trigger, panel, listeners } = activePopover;
        activePopover = undefined;
        listeners.abort();
        trigger.setAttribute('aria-expanded', 'false');
        if (panel.matches(':popover-open')) panel.hidePopover();
        return trigger;
    }

    function filterPopover(className, id, label) {
        const panel = node('div', undefined, className);
        panel.id = id;
        panel.popover = 'auto';
        panel.setAttribute('aria-label', label);
        panel.addEventListener('toggle', event => {
            if (event.newState === 'closed' && activePopover?.panel === panel && !panel.matches(':popover-open'))
                closePopover();
        });
        return panel;
    }

    function showPopover(trigger, panel, calendarAnchor) {
        const listeners = new AbortController();
        const settings = { signal: listeners.signal, passive: true };
        const place = () => {
            const bounds = trigger.getBoundingClientRect();
            const scrollport = scroller?.getBoundingClientRect();
            if (scrollport && (bounds.bottom <= scrollport.top || bounds.top >= scrollport.bottom)) {
                closePopover();
                return;
            }

            const anchor = calendarAnchor?.getBoundingClientRect() ?? bounds;
            const maximumWidth = window.innerWidth - 2 * MARGIN;
            panel.style.width = `${Math.min(maximumWidth, Math.max(anchor.width, calendarAnchor ? 284 : 176))}px`;
            const left = getComputedStyle(trigger).direction === 'rtl' ? anchor.right - panel.offsetWidth : anchor.left;
            panel.style.left = `${clampToView(left, panel.offsetWidth, window.innerWidth)}px`;
            let belowLimit = preview?.getBoundingClientRect().top;
            if (calendarAnchor && belowLimit !== undefined) {
                panel.style.maxHeight = '';
                const available = Math.max(bounds.top - MARGIN, belowLimit - bounds.bottom);
                if (panel.offsetHeight + 4 > available)
                    belowLimit = undefined;
            }
            placeBelowOrAbove(panel, bounds, 4, belowLimit);
        };
        const resize = new ResizeObserver(place);
        listeners.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
        activePopover = { trigger, panel, listeners };
        panel.showPopover({ source: trigger });
        trigger.setAttribute('aria-expanded', 'true');
        place();
        if (listeners.signal.aborted) return;
        if (calendarAnchor) panel.addEventListener('keydown', event => {
            if (event.key !== 'Tab') return;
            requestAnimationFrame(() => {
                if (!listeners.signal.aborted && !panel.contains(document.activeElement))
                    closePopover();
            });
        }, { signal: listeners.signal });
        resize.observe(dialog);
        if (preview) resize.observe(preview);
        scroller?.addEventListener('scroll', place, settings);
        window.addEventListener('resize', place, settings);
    }

    function renderDates(target, rule, range, id) {
        const panel = filterPopover('demo-export-condition-calendar os-grid-filter os-grid-date-menu', `${id}-calendar`,
            text('conditionChooseDate'));
        panel.setAttribute('role', 'dialog');
        let calendar;
        let active;
        const values = [];
        const display = index => {
            const date = rule.values[index] ?? '';
            const hasDate = validDate(date);
            const time = hasDate ? dateTime(date) : null;
            const { value, full } = values[index];
            const placeholder = text('conditionChooseDate');
            value.dir = hasDate ? 'ltr' : 'auto';
            if (hasDate)
                value.replaceChildren(...compactDate.formatToParts(time).flatMap(part =>
                    part.type === 'literal' ? [part.value, node('wbr')] : [part.value]));
            else
                value.textContent = placeholder;
            full.textContent = hasDate ? spokenDate.format(time) : placeholder;
        };
        for (let index = 0; index < (range ? 2 : 1); index++) {
            const caption = text(range ? index === 0 ? 'conditionStart' : 'conditionEnd' : 'conditionValue');
            const trigger = node('button', undefined, 'os-grid-date-field os-field-box');
            trigger.type = 'button';
            trigger.dataset.conditionValueControl = '';
            trigger.setAttribute('aria-describedby', id);
            trigger.setAttribute('aria-controls', panel.id);
            trigger.setAttribute('aria-expanded', 'false');
            trigger.setAttribute('aria-haspopup', 'dialog');
            const label = node('span', caption, range ? 'demo-export-condition-bound' : 'demo-export-condition-label');
            label.id = `${id}-date-label-${index}`;
            const value = node('bdi');
            value.setAttribute('aria-hidden', 'true');
            const full = node('span');
            full.id = `${id}-date-value-${index}`;
            full.hidden = true;
            values.push({ value, full });
            display(index);
            trigger.setAttribute('aria-labelledby', `${label.id} ${full.id}`);
            trigger.append(label, value, full);
            if (calendarIcon) trigger.append(calendarIcon.content.cloneNode(true));
            trigger.addEventListener('click', event => {
                if (closePopover() === trigger) return;
                if (!calendar) {
                    panel.append(calendarTemplate.content.cloneNode(true));
                    calendar = wireGridCalendar(panel, config.calendar, () => rule.values.map(dateTime), time => {
                        rule.values[active] = isoDate(time);
                        display(active);
                        closePopover()?.focus({ preventScroll: true });
                        change(rule, Boolean(rule.values[0] && (!range || rule.values[1])));
                    });
                }
                active = index;
                const selected = dateTime(rule.values[index]);
                calendar.show(Number.isFinite(selected) ? selected : undefined);
                showPopover(trigger, panel, target);
                if (event.detail === 0 && panel.matches(':popover-open')) calendar.focusDay();
            });
            target.append(trigger);
        }
        target.append(panel);
    }

    function choiceField(rule, column, id) {
        const trigger = node('button', undefined, 'os-field-box demo-export-choice-trigger');
        trigger.type = 'button';
        trigger.dataset.conditionValueControl = '';
        trigger.setAttribute('aria-describedby', id);
        const caption = node('span', text('conditionValue'), 'demo-export-condition-label');
        caption.id = `${id}-choice-label`;
        const value = node('bdi');
        value.id = `${id}-choice-value`;
        trigger.setAttribute('aria-labelledby', `${caption.id} ${value.id}`);
        const panel = filterPopover('demo-export-choice-options', `${id}-choices`, column.title);
        panel.setAttribute('role', 'group');
        trigger.setAttribute('aria-controls', panel.id);
        trigger.setAttribute('aria-expanded', 'false');
        const options = choicesFor(column);
        function display() {
            const labels = rule.values.map(key => options.find(choice => choice.value === key)?.label ?? key);
            value.textContent = labels.length === 0 ? text('conditionChooseValues')
                : labels.length <= 2 ? choiceNames.format(labels) : text('selectionCount', number(labels.length));
        }
        for (const option of options) {
            const input = node('input');
            input.type = 'checkbox';
            input.value = option.value;
            input.checked = rule.values.includes(option.value);
            const label = node('label', undefined, 'demo-export-check-row');
            label.append(input, node('bdi', option.label));
            panel.append(label);
            input.addEventListener('change', () => {
                rule.values = [...panel.querySelectorAll('input:checked')].map(checked => checked.value);
                display();
                change(rule);
            });
        }
        display();
        trigger.append(value);
        if (choiceIcon) trigger.append(choiceIcon.content.cloneNode(true));
        trigger.addEventListener('click', () => {
            if (closePopover() !== trigger)
                showPopover(trigger, panel);
        });
        const wrapper = node('div', undefined, 'demo-export-condition-field');
        wrapper.append(caption, trigger, panel);
        return wrapper;
    }

    function renderValue(target, rule, column, id) {
        if (activePopover && target.contains(activePopover.trigger)) closePopover();
        target.replaceChildren();
        const range = rule.operator === 'between';
        const type = column?.type;
        target.toggleAttribute('data-range', range);
        target.toggleAttribute('data-date', type === 'date');
        target.toggleAttribute('data-numeric', numeric(type));
        if (column?.type === 'date') {
            renderDates(target, rule, range, id);
            return;
        }
        if (column?.type === 'choice') {
            target.append(choiceField(rule, column, id));
            return;
        }
        if (column?.type === 'boolean') {
            const input = select(choicesFor(column), rule.values[0], text('conditionValue'));
            input.dataset.conditionValueControl = '';
            input.setAttribute('aria-describedby', id);
            input.addEventListener('change', () => {
                rule.values = input.value ? [input.value] : [];
                change(rule);
            });
            target.append(field(text('conditionValue'), input));
            return;
        }
        for (let index = 0; index < (range ? 2 : 1); index++) {
            const caption = text(range ? index === 0 ? 'conditionStart' : 'conditionEnd' : 'conditionValue');
            const input = node('input', undefined, 'os-field-box');
            input.type = 'text';
            input.disabled = !column;
            input.dir = numeric(type) ? 'ltr' : 'auto';
            input.inputMode = type === 'integer' ? 'numeric' : type === 'decimal' ? 'decimal' : 'text';
            input.maxLength = type === 'decimal' ? 30 : type === 'integer' ? 24 : 60;
            input.value = rule.values[index] ?? '';
            input.dataset.conditionValueControl = '';
            input.setAttribute('aria-describedby', id);
            const onInput = () => {
                rule.values[index] = normalizeValue(input.value, type);
                change(rule, Boolean(rule.values[0] && (!range || rule.values[1])), 240);
            };
            if (numeric(type)) wireNumericInput(input, type, onInput);
            else input.addEventListener('input', onInput);
            target.append(field(caption, input, range && numeric(type)));
        }
    }

    function syncList() {
        empty.hidden = rules.length > 0;
        add.disabled = rules.length >= limit;
    }

    function rowFor(rule) {
        const row = node('div', undefined, 'demo-export-condition');
        const controls = node('div', undefined, 'demo-export-condition-controls');
        const columnInput = select(config.filterColumns.map(column => ({ value: column.key, label: column.title })),
            rule.column, text('conditionSelectColumn'));
        columnInput.dataset.conditionColumn = '';
        const operationInput = select([], rule.operator);
        operationInput.dataset.conditionOperator = '';
        const value = node('div', undefined, 'demo-export-condition-value');
        const id = `${dialog.id}-condition-${++nextId}-error`;
        const error = node('p', undefined, 'demo-export-condition-error demo-export-error');
        error.id = id;
        error.hidden = true;
        error.setAttribute('role', 'alert');
        const remove = removeTemplate?.content.firstElementChild.cloneNode(true) ?? node('button', '×', 'demo-export-condition-remove');
        remove.type = 'button';
        remove.setAttribute('aria-label', text('conditionRemove'));
        remove.addEventListener('click', () => {
            if (activePopover && row.contains(activePopover.trigger)) closePopover();
            const index = rules.indexOf(rule);
            rules.splice(index, 1);
            rows.delete(rule);
            row.remove();
            syncList();
            (list.children[Math.min(index, rules.length - 1)]?.querySelector('[data-condition-column]') ?? add).focus();
            onChange(0);
        });

        function refreshColumn() {
            const column = columns.get(rule.column);
            const available = column ? operators[column.type] : [];
            operationInput.disabled = available.length < 2;
            operationInput.replaceChildren(...available.map(operator => new Option(operatorLabel(operator), operator, false, operator === rule.operator)));
            renderValue(value, rule, column, id);
        }
        columnInput.addEventListener('change', () => {
            rule.column = columnInput.value;
            const column = columns.get(rule.column);
            rule.operator = column ? operators[column.type][0] : '';
            rule.values = [];
            refreshColumn();
            change(rule);
        });
        operationInput.addEventListener('change', () => {
            const column = columns.get(rule.column);
            const previous = rule.operator;
            rule.operator = operationInput.value;
            if (column.type !== 'choice') {
                const index = previous === 'between' && upperBounds.has(rule.operator) ? 1 : 0;
                rule.values = rule.values.slice(index, rule.operator === 'between' ? 2 : index + 1);
                renderValue(value, rule, column, id);
            }
            change(rule);
        });

        controls.append(field(text('conditionColumn'), columnInput), field(text('conditionOperator'), operationInput), value, remove);
        row.append(controls, error);
        rows.set(rule, row);
        refreshColumn();
        return row;
    }

    add.addEventListener('click', () => {
        if (!rules || rules.length >= limit) return;
        const rule = { column: '', operator: '', values: [] };
        rules.push(rule);
        const row = rowFor(rule);
        row.dataset.conditionAdded = '';
        list.append(row);
        syncList();
        row.querySelector('[data-condition-column]').focus();
        onChange(0);
    });
    return {
        closePopover,
        inheritedLabel,
        load(report) {
            closePopover();
            migrate(report);
            rules = report.conditions;
            rows.clear();
            list.replaceChildren(...rules.map(rowFor));
            syncList();
        },
        hasErrors() {
            return rules.some(errorFor);
        },
        forPreview() {
            return rules.filter(rule => !errorFor(rule));
        },
        revealErrors() {
            for (const rule of rules) updateError(rule, errorFor(rule), true);
        },
        focus(invalid = false) {
            const rule = invalid ? rules.find(errorFor) : rules[0];
            const row = rows.get(rule);
            const input = rule?.column ? row.querySelector('[data-condition-value-control]') : row?.querySelector('[data-condition-column]');
            (input ?? add).focus();
        },
        labels(report) {
            return (report.conditions ?? []).flatMap(rule => {
                const column = columns.get(rule.column);
                if (!column) return [];
                const options = choicesFor(column);
                const values = rule.values.map(value => column.type === 'date' && validDate(value) ? dateFormat.format(dateTime(value))
                    : numeric(column.type) ? number(Number(value))
                        : options.find(option => option.value === value)?.label ?? value);
                return [`${column.title} ${operatorLabel(rule.operator)} ${values.join(' · ')}`];
            });
        }
    };
}
