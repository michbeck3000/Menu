const APP_JS_URL = 'https://www.tafelwerk-leipzig.de/app.js';
const FALLBACK_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vT_fCihwVSW7KWjxZt0G5pkmDRnV_x2Dd81sZe8UQqz-l8rmkNrz3CP9XlqOt8wZiuS4XSw8979wiEg/pub?gid=150620554&single=true&output=csv';
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const EMPTY_WEEK_MESSAGE = 'Der Menüplan für diese Woche folgt.';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];

function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    const src = text.replace(/^\uFEFF/, '');

    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (quoted) {
            if (c === '"') {
                if (src[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    quoted = false;
                }
            } else {
                field += c;
            }
        } else if (c === '"') {
            quoted = true;
        } else if (c === ',') {
            row.push(field);
            field = '';
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && src[i + 1] === '\n') i++;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += c;
        }
    }
    if (field !== '' || row.length) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}

function parseDate(value) {
    const text = String(value || '').trim();
    let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    let year;
    let month;
    let day;

    if (match) {
        [, year, month, day] = match.map(Number);
    } else if ((match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text))) {
        [, day, month, year] = match.map(Number);
    } else {
        return null;
    }

    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

function formatPrice(value) {
    const text = String(value || '').replace(/\s*(€|eur)\s*$/i, '').trim();
    if (!text) return '';
    if (/^n\/?a$/i.test(text)) return '';
    if (/^\d+(?:[.,]\d{1,2})?$/.test(text)) {
        return `${Number(text.replace(',', '.')).toFixed(2).replace('.', ',')} €`;
    }
    return String(value).trim();
}

function formatPortionPrices(small, large) {
    const smallPrice = formatPrice(small);
    const largePrice = formatPrice(large);
    if (smallPrice && largePrice) return `${largePrice} (klein ${smallPrice})`;
    return largePrice || smallPrice;
}

function cleanName(value) {
    return String(value || '')
        .replace(/\s*\[[^\]]*\]/g, '')
        .replace(/^[\s\-–—|/]+/, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function isReleased(value) {
    return /^(true|wahr|ja|yes|x|1|✓|✔)$/i.test(String(value || '').trim());
}

function positionOrder(value) {
    const text = String(value || '').trim().toLowerCase();
    if (text === 'suppe') return 0;
    const match = /^gericht\s*(\d+)$/.exec(text);
    return match ? Number(match[1]) : 99;
}

function isNote(value) {
    return /^(hinweis|geschlossen|feiertag)$/.test(String(value || '').trim().toLowerCase());
}
function toDateKey(date) {
    return date.toISOString().slice(0, 10);
}

function targetMonday(now = new Date()) {
    const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const dayOfWeek = today.getUTCDay();
    const monday = new Date(today);
    monday.setUTCDate(monday.getUTCDate() - ((dayOfWeek + 6) % 7));
    if (dayOfWeek === 0 || dayOfWeek === 6) {
        monday.setUTCDate(monday.getUTCDate() + 7);
    }
    return monday;
}

function emptyWeek() {
    const menu = {};
    for (const day of DAYS) {
        menu[day] = [{
            name: EMPTY_WEEK_MESSAGE,
            price: '',
            description: '',
            bistro: 'Tafelwerk',
            type: 'meat'
        }];
    }
    return menu;
}

async function resolveCsvUrl() {
    try {
        const response = await fetch(APP_JS_URL, { headers: { 'User-Agent': USER_AGENT } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const appJs = await response.text();
        const match = appJs.match(/csvUrl\s*:\s*["']([^"']+)["']/);
        if (match) return match[1];
    } catch (error) {
        console.warn('Tafelwerk: CSV-URL konnte nicht aus app.js gelesen werden:', error.message);
    }
    return FALLBACK_CSV_URL;
}

export async function scrapeTafelwerk({ now = new Date() } = {}) {
    try {
        const csvUrl = await resolveCsvUrl();
        const response = await fetch(csvUrl, { headers: { 'User-Agent': USER_AGENT } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const csvText = await response.text();
        const rows = parseCsv(csvText);

        if (!rows.length) throw new Error('CSV ist leer');

        const header = rows[0].map(h => h.trim().toLowerCase());
        const column = (pattern) => header.findIndex(h => pattern.test(h));
        const columns = {
            date: column(/^datum/),
            released: column(/^freigegeben/),
            position: column(/^position/),
            de: column(/^gericht/),
            tags: column(/^kennzeichnung/),
            small: column(/^preis klein$/),
            large: column(/^preis groß$/)
        };

        if (columns.date < 0 || columns.released < 0 || columns.position < 0 || columns.de < 0) {
            throw new Error("Spalten 'Datum', 'Freigegeben', 'Position' und 'Gericht' fehlen");
        }

        const cell = (row, index) => (index >= 0 ? String(row[index] || '').trim() : '');
        const dishesByDate = new Map();

        for (const row of rows.slice(1)) {
            if (!isReleased(cell(row, columns.released))) continue;

            const date = parseDate(cell(row, columns.date));
            if (!date) continue;

            const name = cleanName(cell(row, columns.de));
            if (!name) continue;

            const position = cell(row, columns.position);
            const key = toDateKey(date);
            if (!dishesByDate.has(key)) {
                dishesByDate.set(key, { date, dishes: [] });
            }

            const tags = cell(row, columns.tags).toLowerCase();
            let type = 'meat';
            if (tags.includes('vegan')) {
                type = 'vegan';
            } else if (tags.includes('vegetarisch') || tags.includes('vegetarian')) {
                type = 'vegetarian';
            } else if (tags.includes('fisch') || /fisch|lachs|forelle|thunfisch|zander|garnelen|hering/i.test(name)) {
                type = 'fish';
            }

            dishesByDate.get(key).dishes.push({
                order: isNote(position) ? 99 : positionOrder(position),
                note: isNote(position),
                name,
                price: isNote(position) ? '' : formatPortionPrices(cell(row, columns.small), cell(row, columns.large)),
                type
            });
        }

        const weeks = new Map();
        for (const { date, dishes } of dishesByDate.values()) {
            const dayIndex = (date.getUTCDay() + 6) % 7;
            if (dayIndex > 4) continue;

            // Hinweiszeilen (Ruhetag, Feiertag) nur zeigen, wenn es sonst keine Gerichte gibt.
            const realDishes = dishes.filter(d => !d.note);
            const dayDishes = realDishes.length ? realDishes : dishes;

            const monday = new Date(date);
            monday.setUTCDate(monday.getUTCDate() - dayIndex);
            const weekKey = toDateKey(monday);

            if (!weeks.has(weekKey)) weeks.set(weekKey, {});
            weeks.get(weekKey)[DAYS[dayIndex]] = dayDishes
                .sort((a, b) => a.order - b.order)
                .map(dish => ({
                    name: dish.name,
                    price: dish.price,
                    description: '',
                    type: dish.type,
                    bistro: 'Tafelwerk'
                }));
        }

        const week = weeks.get(toDateKey(targetMonday(now)));
        if (!week) {
            console.log('Tafelwerk: Menüplan für die Zielwoche noch nicht veröffentlicht');
            return emptyWeek();
        }

        const dishCount = Object.values(week).reduce((sum, dishes) => sum + dishes.length, 0);
        console.log(`Tafelwerk: ${dishCount} Gerichte geladen`);
        return week;

    } catch (error) {
        console.warn('Tafelwerk scraper error:', error.message);
        return {};
    }
}
