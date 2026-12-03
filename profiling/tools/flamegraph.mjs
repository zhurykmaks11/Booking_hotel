// Лаб. №9: .cpuprofile → Flame Graph (SVG) + текстовий звіт (де витрачається CPU).
//
//   node profiling/tools/flamegraph.mjs profiling/before/api-1.cpuprofile "Before: GET /rooms/search + /hotels/:id"
//   → profiling/before/api-1.svg  — flame graph: ширина блоку = частка часу CPU, знизу вгору — стек викликів
//   → profiling/before/api-1.md   — розподіл часу за модулями і топ функцій за власним часом (self time)
//
// Self time — час, коли функція сама на вершині стеку; Total — разом з усім, що вона викликала.
import { readFileSync, writeFileSync } from 'node:fs';

const [file, title = file] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(file, 'utf8'));
const base = file.replace(/\.cpuprofile$/, '');

// ---------------------------------------------------------------- самочас кожного вузла з семплів
const byId = new Map(profile.nodes.map((n) => [n.id, { ...n, self: 0, total: 0 }]));
const { samples, timeDeltas } = profile;
for (let i = 0; i < samples.length; i++) {
    // Семпл i триває до наступного (timeDeltas[i + 1]); для останнього — середній інтервал
    const dt = i + 1 < timeDeltas.length ? timeDeltas[i + 1] : (profile.endTime - profile.startTime) / samples.length;
    byId.get(samples[i]).self += Math.max(0, dt) / 1000; // мкс → мс
}
const root = byId.get(profile.nodes[0].id);
const totalOf = (n) => (n.total = n.self + (n.children ?? []).reduce((a, id) => a + totalOf(byId.get(id)), 0));
totalOf(root);

// ---------------------------------------------------------------- категорія кадру: наш код / пакет / Node / VM
function category(cf) {
    const url = cf.url || '';
    if (!url) {
        if (cf.functionName === '(garbage collector)') return 'GC (garbage collector)';
        if (cf.functionName === '(idle)') return '(idle)';
        if (cf.functionName === '(program)') return 'V8 / native (program)';
        return 'V8 / native (program)';
    }
    if (url.startsWith('node:')) return 'Node.js core (node:*)';
    const m = url.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/);
    if (m) return m[1];
    const app = url.match(/\/app\/dist\/(.+?)\.js/);
    if (app) return `app: ${app[1].replace(/^src\//, '')}`;
    return url;
}
const label = (cf) => `${cf.functionName || '(anonymous)'}`;
const where = (cf) => {
    const url = (cf.url || '').replace(/^file:\/\//, '').replace(/^.*node_modules\//, '').replace(/^\/app\/dist\//, '');
    return url ? `${url}:${cf.lineNumber + 1}` : '';
};

const nodes = [...byId.values()];
const wall = nodes.reduce((a, n) => a + n.self, 0);
const idle = nodes.filter((n) => n.callFrame.functionName === '(idle)').reduce((a, n) => a + n.self, 0);
const busy = wall - idle;
const pct = (ms, of = busy) => ((ms / of) * 100).toFixed(1);

// Розподіл власного часу за категоріями (групуємо «app: ...» в один рядок і окремо деталізуємо)
const cats = new Map();
for (const n of nodes) {
    const c = category(n.callFrame);
    if (c === '(idle)') continue;
    const key = c.startsWith('app: ') ? 'app (наш код, dist/src)' : c;
    cats.set(key, (cats.get(key) ?? 0) + n.self);
}
// Топ функцій за self time (однакові функції з різних стеків сумуються)
const fns = new Map();
for (const n of nodes) {
    const c = category(n.callFrame);
    if (c === '(idle)') continue;
    const key = `${label(n.callFrame)}|${where(n.callFrame)}|${c}`;
    fns.set(key, (fns.get(key) ?? 0) + n.self);
}
// Total (inclusive) для функцій нашого коду: скільки CPU «під» кожним обробником
const appTotals = new Map();
(function walk(n, stack) {
    const c = category(n.callFrame);
    const key = c.startsWith('app: ') ? `${label(n.callFrame)} (${where(n.callFrame)})` : null;
    const fresh = key && !stack.has(key); // рекурсію не рахуємо двічі
    if (fresh) appTotals.set(key, (appTotals.get(key) ?? 0) + n.total);
    const next = fresh ? new Set(stack).add(key) : stack;
    for (const id of n.children ?? []) walk(byId.get(id), next);
})(root, new Set());

const md = [
    `# CPU-профіль: ${title}`,
    '',
    `Файл: \`${file.replace(/^.*profiling\//, 'profiling/')}\`. Тривалість ${(wall / 1000).toFixed(1)} с, семплів ${samples.length}; ` +
        `main thread зайнятий ${pct(busy, wall)}% часу (решта — idle: event loop чекає I/O).`,
    '',
    '## Куди йде CPU (self time за модулями, % від зайнятого часу)',
    '',
    '| Модуль | мс | % |',
    '|---|---:|---:|',
    ...[...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `| ${k} | ${v.toFixed(0)} | ${pct(v)} |`),
    '',
    '## Топ-25 функцій за власним часом (self time)',
    '',
    '| Функція | Де | Модуль | мс | % |',
    '|---|---|---|---:|---:|',
    ...[...fns.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([k, v]) => {
            const [fn, loc, c] = k.split('|');
            return `| \`${fn}\` | ${loc} | ${c} | ${v.toFixed(0)} | ${pct(v)} |`;
        }),
    '',
    '## Наш код: total time (разом з викликаними бібліотеками)',
    '',
    '| Функція | мс | % |',
    '|---|---:|---:|',
    ...[...appTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `| \`${k}\` | ${v.toFixed(0)} | ${pct(v)} |`),
    '',
];
writeFileSync(`${base}.md`, md.join('\n'));

// ---------------------------------------------------------------- SVG flame graph
const W = 1800;
const H_ROW = 17;
const MIN_PX = 0.4;
const rows = [];
(function layout(n, x, depth) {
    const w = (n.total / busy) * W;
    if (w < MIN_PX) return;
    if (n !== root) rows.push({ n, x, w, depth });
    let cx = x;
    const kids = (n.children ?? []).map((id) => byId.get(id)).filter((k) => k.callFrame.functionName !== '(idle)');
    kids.sort((a, b) => label(a.callFrame).localeCompare(label(b.callFrame)));
    for (const k of kids) {
        layout(k, cx, depth + 1);
        cx += (k.total / busy) * W;
    }
})(
    { ...root, total: busy, children: root.children.filter((id) => byId.get(id).callFrame.functionName !== '(idle)') },
    0,
    0,
);
const maxDepth = Math.max(...rows.map((r) => r.depth));
const height = (maxDepth + 1) * H_ROW + 60;
function color(cf) {
    const c = category(cf);
    if (c.startsWith('app: ')) return '#f28e2b'; // наш код — помаранчевий
    if (c.startsWith('GC')) return '#e15759'; // збирач сміття — червоний
    if (c.startsWith('V8')) return '#bab0ac';
    if (c.startsWith('Node.js')) return '#76b7b2';
    let h = 0;
    for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const palette = ['#edc948', '#59a14f', '#4e79a7', '#b07aa1', '#9c755f', '#ff9da7', '#8cd17d', '#a0cbe8'];
    return palette[h % palette.length];
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" font-family="Consolas,monospace" font-size="11">`,
    `<rect width="100%" height="100%" fill="#fff"/>`,
    `<text x="8" y="18" font-size="15" font-family="Segoe UI,sans-serif">${esc(title)}</text>`,
    `<text x="8" y="36" fill="#555" font-family="Segoe UI,sans-serif">CPU main thread ${(busy / 1000).toFixed(1)} с із ${(wall / 1000).toFixed(1)} с; ширина = частка CPU. ` +
        `Кольори: помаранчевий — наш код, червоний — GC, сірий — V8/native, бірюзовий — Node.js core, інші — пакети npm. Наведіть на блок — підказка.</text>`,
    ...rows.map(({ n, x, w, depth }) => {
        const y = height - (depth + 1) * H_ROW - 4;
        const name = `${label(n.callFrame)} ${where(n.callFrame)}`.trim();
        const tip = `${name} [${category(n.callFrame)}] — total ${pct(n.total)}%, self ${pct(n.self)}%`;
        const chars = Math.floor((w - 4) / 6.2);
        const text = chars >= 3 ? (name.length > chars ? `${name.slice(0, chars - 1)}…` : name) : '';
        return (
            `<g><title>${esc(tip)}</title><rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(w - 0.3, 0.1).toFixed(1)}" height="${H_ROW - 1}" fill="${color(n.callFrame)}" rx="1"/>` +
            (text ? `<text x="${(x + 2).toFixed(1)}" y="${y + 12}">${esc(text)}</text>` : '') +
            '</g>'
        );
    }),
    '</svg>',
];
writeFileSync(`${base}.svg`, svg.join('\n'));
console.log(`Збережено ${base}.svg і ${base}.md (зайнято ${pct(busy, wall)}% main thread)`);
