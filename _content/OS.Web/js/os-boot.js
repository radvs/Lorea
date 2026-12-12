(function () {
    var tag = document.currentScript;

    if (!tag)
        return;

    var key = tag.dataset.key;
    var dark = tag.dataset.dark;
    var light = tag.dataset.light;
    var attr = tag.dataset.attr || 'data-theme';

    if (!key || !dark || !light)
        return;

    try {
        localStorage.removeItem(key);
    } catch {
    }

    var root = document.documentElement;
    var mode = root.dataset.osAccountTheme;
    if (!mode) {
        var prefix = key + '=';
        var cookie = document.cookie.split(';').map(function (part) { return part.trim(); })
            .find(function (part) { return part.startsWith(prefix); });
        mode = cookie ? cookie.slice(prefix.length) : 'system';
    }

    var isDark = mode === 'dark'
        || (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);

    root.setAttribute(attr, isDark ? dark : light);
    root.style.colorScheme = isDark ? 'dark' : 'light';
})();
