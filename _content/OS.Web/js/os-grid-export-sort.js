function element(tag, value, css) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (css) node.className = css;
    return node;
}

export function wireReportSorting(dialog, config, text, n, onChange) {
    const add = dialog.querySelector('[data-add-sort]');
    const list = dialog.querySelector('[data-sort-levels]');
    const levelHead = dialog.querySelector('[data-sort-head]');
    const defaultHint = dialog.querySelector('[data-sort-default]');
    const template = dialog.querySelector('template[data-report-sort-level]');
    const preview = dialog.querySelector('[data-sort-preview-table]');
    const previewHead = preview.querySelector('[data-sort-preview-head]');
    const previewRows = preview.querySelector('[data-sort-preview-rows]');
    const tieNote = dialog.querySelector('[data-sort-preview-tie]');
    const columns = new Map(config.sortColumns.map(column => [column.key, column.title]));
    let levels;

    const directionLabel = direction => text(direction === 'asc' ? 'sortAscending' : 'sortDescending');
    const rank = index => n(index + 1);

    function render(focusIndex, selector = '[data-sort-column]') {
        const selected = new Set(levels.map(level => level.column));
        list.replaceChildren(...levels.map((level, index) => {
            const row = template.content.firstElementChild.cloneNode(true);
            row.dataset.sortLevel = level.column;
            const badge = row.querySelector('[data-sort-rank]');
            badge.textContent = rank(index);
            badge.setAttribute('aria-label', text('sortRank', rank(index)));

            const column = row.querySelector('[data-sort-column]');
            const direction = row.querySelector('[data-sort-direction]');
            for (const [key, title] of columns) {
                const option = element('option', title);
                option.value = key;
                option.disabled = key !== level.column && selected.has(key);
                column.append(option);
            }
            column.value = level.column;
            direction.value = level.direction;

            const actions = [
                ['[data-sort-move="-1"]', 'sortMoveUp', index === 0],
                ['[data-sort-move="1"]', 'sortMoveDown', index === levels.length - 1],
                ['[data-sort-remove]', 'sortRemove', false]
            ];
            for (const [query, label, disabled] of actions) {
                const button = row.querySelector(query);
                button.disabled = disabled;
                button.title = text(label, rank(index));
                button.setAttribute('aria-label', button.title);
            }
            return row;
        }));
        add.disabled = selected.size >= columns.size;
        levelHead.hidden = levels.length === 0;
        defaultHint.hidden = levels.length !== 0;
        if (focusIndex !== undefined) {
            const row = list.children[focusIndex];
            (row?.querySelector(`${selector}:not(:disabled)`) ?? row?.querySelector('[data-sort-column]') ?? add).focus();
        }
    }

    add.addEventListener('click', () => {
        const column = [...columns.keys()].find(key => !levels.some(level => level.column === key));
        if (!column) return;
        levels.push({ column, direction: 'asc' });
        render(levels.length - 1);
        onChange();
    });

    list.addEventListener('change', event => {
        const input = event.target;
        const row = input.closest('[data-sort-level]');
        if (!row) return;
        const index = Array.prototype.indexOf.call(list.children, row);
        const level = levels[index];
        if (input.matches('[data-sort-column]') && columns.has(input.value) &&
            !levels.some((other, otherIndex) => otherIndex !== index && other.column === input.value)) {
            level.column = input.value;
            render(index);
        } else if (input.matches('[data-sort-direction]') && (input.value === 'asc' || input.value === 'desc')) {
            level.direction = input.value;
        } else {
            return;
        }
        onChange();
    });

    list.addEventListener('click', event => {
        const button = event.target.closest('[data-sort-move], [data-sort-remove]');
        if (!button || button.disabled) return;
        const row = button.closest('[data-sort-level]');
        const index = Array.prototype.indexOf.call(list.children, row);
        if (button.hasAttribute('data-sort-remove')) {
            levels.splice(index, 1);
            render(Math.min(index, levels.length - 1));
        } else {
            const position = index + Number(button.dataset.sortMove);
            if (position < 0 || position >= levels.length) return;
            [levels[index], levels[position]] = [levels[position], levels[index]];
            render(position, `[data-sort-move="${button.dataset.sortMove}"]`);
        }
        onChange();
    });

    function renderPreview(rows, report) {
        const rules = report.sortLevels ?? [];
        const shown = [...new Set(['name', ...(rules.length ? rules.map(level => level.column) : ['category', 'stock'])])];
        preview.hidden = rows.length === 0;
        preview.dataset.stacked = String(shown.length > 3);
        previewHead.replaceChildren(...shown.map(key => {
            const title = columns.get(key);
            const cell = element('th', title);
            cell.scope = 'col';
            const index = rules.findIndex(level => level.column === key);
            if (index >= 0) {
                const direction = rules[index].direction;
                const marker = element('bdi', `${direction === 'asc' ? '↑' : '↓'} ${rank(index)}`, 'demo-export-sort-direction');
                marker.dir = 'ltr';
                marker.setAttribute('aria-hidden', 'true');
                cell.dataset.orderLevel = String(index + 1);
                cell.setAttribute('aria-label', text('sortHeading', title, rank(index), directionLabel(direction)));
                if (index === 0) cell.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
                cell.append(marker);
            }
            return cell;
        }));
        previewRows.replaceChildren(...rows.map(row => {
            const entry = element('tr');
            entry.setAttribute('role', 'row');
            entry.dataset.sku = row.sku;
            for (const key of shown) {
                const name = key === 'name';
                const cell = element(name ? 'th' : 'td');
                if (name) cell.scope = 'row';
                else {
                    const caption = element('span', columns.get(key), 'demo-export-sort-row-label');
                    caption.setAttribute('aria-hidden', 'true');
                    cell.append(caption);
                }
                const value = key === 'stock' ? n(row.stock) : key === 'price' ? row.priceText ?? n(row.price) : row[key];
                const content = element('bdi', value);
                if (key === 'sku') content.dir = 'ltr';
                cell.append(content);
                entry.append(cell);
            }
            return entry;
        }));
        const valueForTie = (row, key) => {
            if (key === 'category') return row.categoryKey ?? row.category;
            if (key === 'updated') return row.updatedIso ?? row.updated;
            return row[key];
        };
        tieNote.hidden = !rules.length || !rows.some((row, index) => index > 0 &&
            rules.every(({ column }) => valueForTie(row, column) === valueForTie(rows[index - 1], column)));
    }

    return {
        load(report) {
            levels = report.sortLevels ??= [];
            render();
        },
        labels(report) {
            return (report.sortLevels ?? []).map(({ column, direction }) =>
                `${columns.get(column)} ${directionLabel(direction)}`);
        },
        focus() {
            (list.querySelector('[data-sort-column]') ?? add).focus();
        },
        renderPreview
    };
}
