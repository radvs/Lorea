const DAY = 86400000;

export function wireGridCalendar(calendar, { locale, name: calendarName, firstDay }, selectedDates, selectDate) {
    const format = options => new Intl.DateTimeFormat(locale, { calendar: calendarName, timeZone: 'UTC', ...options });
    const fullDate = format({ dateStyle: 'full' });
    const monthName = format({ month: 'long' });
    const weekday = format({ weekday: calendarName === 'persian' ? 'narrow' : 'short' });
    const number = new Intl.NumberFormat(locale, { useGrouping: false });
    const dateParts = format({ year: 'numeric', month: 'numeric', day: 'numeric', numberingSystem: 'latn' });

    const month = calendar.querySelector('[data-os-grid-date-month]');
    const year = calendar.querySelector('[data-os-grid-date-year]');
    const days = calendar.querySelector('[data-os-grid-date-days]');
    const todayButton = calendar.querySelector('[data-os-grid-date-today]');
    let today;
    let anchor;
    let tabbableDay;

    function parts(time) {
        const result = {};
        for (const { type, value } of dateParts.formatToParts(time)) {
            if (type !== 'literal')
                result[type] = Number(value);
        }
        return result;
    }

    const monthStart = time => time - (parts(time).day - 1) * DAY;
    const adjacentMonth = (start, step) => monthStart(start + (step < 0 ? -1 : 32) * DAY);

    function setOptions(select, options, selected) {
        select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
        select.value = String(selected);
    }

    function drawSelection() {
        const selected = selectedDates();
        const [start, end] = selected;
        for (const button of days.querySelectorAll('button')) {
            const time = Number(button.dataset.date);
            button.setAttribute('aria-pressed', String(selected.includes(time)));
            button.toggleAttribute('data-between', start != null && end != null && time > start && time < end);
        }
    }

    function renderMonth() {
        const selected = parts(anchor);
        const currentYear = parts(today).year;
        const yearsFrom = Math.min(currentYear - 12, selected.year);
        const yearsTo = Math.max(currentYear + 5, selected.year);
        let first = anchor;
        for (let index = 1; index < selected.month; index++)
            first = adjacentMonth(first, -1);

        const months = [];
        for (let index = 1; index <= 12; index++) {
            months.push([index, monthName.format(first)]);
            first = adjacentMonth(first, 1);
        }
        setOptions(month, months, selected.month);
        setOptions(year, Array.from({ length: yearsTo - yearsFrom + 1 }, (_, index) => {
            const value = yearsFrom + index;
            return [value, number.format(value)];
        }), selected.year);

        const leading = (new Date(anchor).getUTCDay() - Number(firstDay) + 7) % 7;
        const last = adjacentMonth(anchor, 1);
        if (todayButton && !(tabbableDay >= anchor && tabbableDay < last))
            tabbableDay = today >= anchor && today < last ? today : anchor;
        const cells = Array.from({ length: 42 }, (_, index) => {
            const time = anchor + (index - leading) * DAY;
            if (time < anchor || time >= last)
                return document.createElement('span');

            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.date = String(time);
            button.textContent = number.format(index - leading + 1);
            button.setAttribute('aria-label', fullDate.format(time));
            if (todayButton) button.tabIndex = time === tabbableDay ? 0 : -1;
            if (time === today)
                button.setAttribute('aria-current', 'date');
            return button;
        });
        days.replaceChildren(...cells);
        drawSelection();
    }

    const weekStart = Date.UTC(2026, 10, 29) + Number(firstDay) * DAY;
    calendar.querySelector('[data-os-grid-date-week]').replaceChildren(...Array.from({ length: 7 }, (_, index) => {
        const cell = document.createElement('span');
        cell.textContent = weekday.format(weekStart + index * DAY);
        return cell;
    }));

    function jump() {
        const target = Number(year.value) * 12 + Number(month.value);
        const current = parts(anchor);
        const offset = target - (current.year * 12 + current.month);
        anchor = monthStart(anchor + Math.round(offset * 365.2425 / 12) * DAY);
        let at = parts(anchor);
        while (at.year * 12 + at.month !== target) {
            anchor = adjacentMonth(anchor, Math.sign(target - (at.year * 12 + at.month)));
            at = parts(anchor);
        }
        renderMonth();
    }

    month.addEventListener('change', jump);
    year.addEventListener('change', jump);
    for (const button of calendar.querySelectorAll('[data-os-grid-date-step]')) {
        button.addEventListener('click', () => {
            anchor = adjacentMonth(anchor, Number(button.dataset.osGridDateStep));
            renderMonth();
        });
    }
    function choose(time) {
        selectDate(time);
        drawSelection();
    }

    days.addEventListener('click', event => {
        const button = event.target.closest('button[data-date]');
        if (button) choose(Number(button.dataset.date));
    });
    if (todayButton) {
        todayButton.addEventListener('click', () => choose(today));
        days.addEventListener('focusin', event => {
            const button = event.target.closest('button[data-date]');
            if (!button || button.tabIndex === 0) return;
            days.querySelector('button[tabindex="0"]')?.setAttribute('tabindex', '-1');
            button.tabIndex = 0;
            tabbableDay = Number(button.dataset.date);
        });
        days.addEventListener('keydown', event => {
            const button = event.target.closest('button[data-date]');
            if (!button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

            const forward = getComputedStyle(days).direction === 'rtl' ? -1 : 1;
            const offset = { ArrowRight: forward, ArrowLeft: -forward, ArrowDown: 7, ArrowUp: -7 }[event.key];
            if (!offset) return;
            event.preventDefault();

            const nextDay = Number(button.dataset.date) + offset * DAY;
            const nextMonth = monthStart(nextDay);
            if (nextMonth !== anchor) {
                anchor = nextMonth;
                tabbableDay = nextDay;
                renderMonth();
            }
            focusDay(nextDay);
        });
    }

    function focusDay(time = tabbableDay) {
        days.querySelector(`button[data-date="${time}"]`)?.focus();
    }

    return {
        parts,
        focusDay,
        show(value, reset = false) {
            const now = new Date();
            today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            anchor = monthStart(value ?? (reset ? today : anchor ?? today));
            tabbableDay = value;
            renderMonth();
        }
    };
}

export function wireDateFilter(panel, form, calendar, focusTrigger) {
    const { locale, calendar: calendarName, firstDay } = calendar.dataset;
    const shortDate = new Intl.DateTimeFormat(locale, { calendar: calendarName, timeZone: 'UTC', dateStyle: 'medium' });
    const fields = Array.from(calendar.querySelectorAll('[data-os-grid-date-bound]'));
    const inputs = Array.from(calendar.querySelectorAll('input[type="hidden"]'));
    const error = calendar.querySelector('[data-os-grid-date-error]');
    const confirm = form.querySelector('button[type="submit"]');
    const cancel = form.querySelector('[data-os-grid-filter-cancel]');
    const initial = inputs.map(input => {
        const time = Date.parse(`${input.defaultValue}T00:00:00Z`);
        return Number.isFinite(time) ? time : null;
    });
    const draft = [...initial];
    let active = 0;
    const picker = wireGridCalendar(calendar, { locale, name: calendarName, firstDay }, () => draft, value => {
        draft[active] = value;
        if (active === 0 && draft[1] === null)
            active = 1;
        drawFields();
    });

    function drawFields() {
        const [start, end] = draft;
        const inverted = start !== null && end !== null && end < start;
        const dirty = draft.some((value, index) => value !== initial[index]);
        fields.forEach((field, index) => {
            field.querySelector('[data-os-grid-date-value]').textContent = draft[index] === null ? '—' : shortDate.format(draft[index]);
            field.setAttribute('aria-pressed', String(index === active));
            if (inverted && index === 1) {
                field.setAttribute('aria-invalid', 'true');
                field.setAttribute('aria-describedby', error.id);
            } else {
                field.removeAttribute('aria-invalid');
                field.removeAttribute('aria-describedby');
            }
        });
        const message = inverted ? error.dataset.rangeMessage.replace('{0}', shortDate.format(start)) : '';
        if (error.textContent !== message)
            error.textContent = message;
        error.hidden = !inverted;
        cancel.disabled = !dirty;
        confirm.disabled = !dirty || inverted;
    }

    fields.forEach((field, index) => field.addEventListener('click', () => {
        active = index;
        picker.show(draft[index]);
        drawFields();
    }));
    cancel.addEventListener('click', () => {
        panel.hidePopover();
        focusTrigger();
    });
    panel.addEventListener('beforetoggle', event => {
        if (event.newState !== 'open')
            return;

        draft.splice(0, draft.length, ...initial);
        active = 0;
        picker.show(initial[0] ?? initial[1] ?? null, true);
        drawFields();
    });
    form.addEventListener('submit', event => {
        if (confirm.disabled)
            event.preventDefault();
    });
    form.addEventListener('formdata', event => {
        inputs.forEach((input, index) => {
            const value = draft[index];
            if (value === null) {
                event.formData.delete(input.name);
            } else if (calendarName === 'persian' && value !== initial[index]) {
                const { year, month, day } = picker.parts(value);
                const localDate = `j:${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
                event.formData.set(input.name, localDate);
            } else {
                event.formData.set(input.name, new Date(value).toISOString().slice(0, 10));
            }
        });
    });
}
