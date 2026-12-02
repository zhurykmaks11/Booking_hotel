// Лаб. №9, п. 2.4: порівняльна таблиця Before vs After.
//   node profiling/tools/compare.mjs   → profiling/RESULTS.md
//
// Джерела: load-tests/results-lab9/lab9-ab-<before|after>-<N>-a.json (+ -docker-stats.csv) — черговані прогони
// profiling/ab-test.sh (before-1, after-1, before-2, after-2, ...), і profiling/<before|after>/api-1-metrics.json
// (профіль api-1, profiling/profile.sh). Значення кожної версії — середнє по її прогонах.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RES = join(ROOT, 'load-tests', 'results-lab9');
const RAMP = 10;
const RAMPDOWN = 5;
const TRIM = 5; // секунди з кожного краю фази утримання (перехідні процеси)
const API_INSTANCES = 3;

function loadRun(test) {
    const k6 = JSON.parse(readFileSync(join(RES, `${test}.json`), 'utf8'));
    const stats = readFileSync(join(RES, `${test}-docker-stats.csv`), 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1);
    const finished = new Date(k6.finishedAt);
    const { LEVELS, HOLD } = k6.config;

    // Час рядка docker stats (локальний HH:MM:SS) → Date поруч із finishedAt
    const toDate = (hms) => {
        const [h, m, s] = hms.split(':').map(Number);
        const d = new Date(finished);
        d.setHours(h, m, s, 0);
        if (d - finished > 12 * 3600e3) d.setDate(d.getDate() - 1);
        if (finished - d > 12 * 3600e3) d.setDate(d.getDate() + 1);
        return d;
    };
    const samples = stats.map((line) => {
        const [time, container, cpu, mem] = line.split(',');
        const used = mem.split('/')[0].trim();
        const mib = parseFloat(used) * (used.endsWith('GiB') ? 1024 : used.endsWith('KiB') ? 1 / 1024 : 1);
        return { at: toDate(time), container, cpu: parseFloat(cpu), mem: mib };
    });

    return k6.rows.map((r) => {
        const i = LEVELS.indexOf(r.vus);
        const after = LEVELS.slice(i + 1).length * (RAMP + HOLD);
        const end = new Date(finished - (RAMPDOWN + after + TRIM) * 1000);
        const start = new Date(end - (HOLD - 2 * TRIM) * 1000);
        const win = samples.filter((s) => s.at >= start && s.at <= end);
        const avgOf = (filter, key) => {
            const xs = win.filter(filter).map((s) => s[key]);
            return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
        };
        const api = (s) => s.container.startsWith('hotel_booking_api_');
        const apiCpu = avgOf(api, 'cpu'); // середнє на один інстанс, % від 1 ядра (ліміт 1 CPU)
        return {
            ...r,
            apiCpu,
            // CPU кластера API на один запит: (частка ядра × інстанси) / RPS
            cpuMsPerReq: apiCpu === null ? null : ((apiCpu / 100) * API_INSTANCES * 1000) / r.rps,
            apiMem: avgOf(api, 'mem'),
            dbCpu: avgOf((s) => s.container === 'database_primary', 'cpu'),
        };
    });
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const f = (n, d = 1) => (n === null || n === undefined || Number.isNaN(n) ? '—' : Number(n).toFixed(d));
const delta = (a, b) => (a && b !== null && b !== undefined ? `${b >= a ? '+' : ''}${(((b - a) / a) * 100).toFixed(1)}%` : '—');

// ---------------------------------------------------------------- черговані прогони
const runs = { before: [], after: [] };
for (const file of readdirSync(RES).sort()) {
    const m = file.match(/^(lab9-ab-(before|after)-(\d+)-a)\.json$/);
    if (m) runs[m[2]].push({ n: Number(m[3]), rows: loadRun(m[1]) });
}
const levels = [...new Set([...runs.before, ...runs.after].flatMap((r) => r.rows.map((x) => x.vus)))].sort((a, b) => a - b);
const agg = (version, vus) => {
    const rows = runs[version].map((r) => r.rows.find((x) => x.vus === vus)).filter(Boolean);
    const avg = (k) => mean(rows.map((r) => r[k]).filter((v) => v !== null));
    return {
        n: rows.length,
        rps: avg('rps'), p50: avg('p50'), p95: avg('p95'), p99: avg('p99'), errorRate: avg('errorRate'),
        apiCpu: avg('apiCpu'), cpuMsPerReq: avg('cpuMsPerReq'), apiMem: avg('apiMem'), dbCpu: avg('dbCpu'),
        p95s: rows.map((r) => f(r.p95)).join(' / '), p99s: rows.map((r) => f(r.p99)).join(' / '), cpus: rows.map((r) => f(r.cpuMsPerReq, 2)).join(' / '),
    };
};

const md = ['# Лаб. №9 — додаток: A/B у закритій моделі навантаження (ступені VUs)', ''];
md.push(
    '> Основне порівняння «до / після» — у відкритій моделі (фіксована частота запитів), [README.md, розд. 8](README.md#8-повторний-експеримент-п-24). ' +
        'Тут — прогони сходинками VUs, як у Лаб. №5. Вони показують, чому для порівняння версій закрита модель не підходить: ' +
        'різниця між прогонами однієї версії (±5 % RPS, ±30 % p99) більша за ефект зміни.',
    '',
);
md.push(
    'Сценарій A (Read-Intensive, Лаб. №5): 60% `GET /rooms/search`, 40% `GET /hotels/:id`, кеш теплий (HIT ≈ 99.5%). ' +
        '3 інстанси API по 1 CPU / 512 МБ за Nginx, PostgreSQL Primary + Replica по 1 CPU, Redis 0.5 CPU, пул Prisma 10 з\'єднань ' +
        '(`load-tests/docker-compose.loadtest.yml`). k6 в окремому контейнері з лімітом 6 CPU (використовує ≤ 2.5 — не вузьке місце), пауза 0.1 с.',
    '',
    `**Методика.** Версії чергувались: ${runs.before.map((r) => `before-${r.n} → after-${r.n}`).join(' → ')}. ` +
        'Перемикання — `profiling/use-version.sh` (ті самі ліміти, свіжі контейнери, розігрів 30 с). Чергування потрібне, бо на ноутбуці ' +
        'фонові процеси змінюють доступний CPU між прогонами (див. розд. «Перша пара»), і без нього дрейф середовища змішується з ефектом зміни. ' +
        'У таблицях — середнє по прогонах версії; у дужках / через «/» — значення окремих прогонів.',
    '',
);

md.push('## Результати за ступенями навантаження', '');
md.push(
    '| VUs | RPS до | RPS після | p95 до, мс | p95 після, мс | p99 до, мс | p99 після, мс | CPU API на запит до, мс | CPU API на запит після, мс | CPU API (на інстанс) до / після, % |',
    '|---|---|---|---|---|---|---|---|---|---|',
);
for (const vus of levels) {
    const [b, a] = [agg('before', vus), agg('after', vus)];
    md.push(
        `| ${vus} | ${f(b.rps)} | ${f(a.rps)} | ${f(b.p95)} (${b.p95s}) | ${f(a.p95)} (${a.p95s}) | ${f(b.p99)} (${b.p99s}) | ${f(a.p99)} (${a.p99s}) | ` +
            `${f(b.cpuMsPerReq, 2)} (${b.cpus}) | ${f(a.cpuMsPerReq, 2)} (${a.cpus}) | ${f(b.apiCpu)} / ${f(a.apiCpu)} |`,
    );
}
md.push('', '«CPU API на запит» = середній CPU інстансу (docker stats) × 3 інстанси / RPS — скільки процесорного часу кластер API витрачає на один запит.', '');

// ---------------------------------------------------------------- підсумкова таблиця п. 2.4
const pb = existsSync(join(ROOT, 'profiling/before/api-1-metrics.json')) ? JSON.parse(readFileSync(join(ROOT, 'profiling/before/api-1-metrics.json'), 'utf8')) : null;
const pa = existsSync(join(ROOT, 'profiling/after/api-1-metrics.json')) ? JSON.parse(readFileSync(join(ROOT, 'profiling/after/api-1-metrics.json'), 'utf8')) : null;
if (runs.before.length && runs.after.length) {
    const top = levels[levels.length - 1];
    const mid = levels.includes(200) ? 200 : levels[Math.max(0, levels.length - 2)];
    const low = levels[0];
    const [bt, at] = [agg('before', top), agg('after', top)];
    const [bm, am] = [agg('before', mid), agg('after', mid)];
    const [bl, al] = [agg('before', low), agg('after', low)];
    md.push('## Зведення (закрита модель)', '');
    md.push('| Метрика / Показник | До оптимізації (Baseline) | Після оптимізації (Optimized) | Дельта (Зміна %) |', '|---|---|---|---|');
    md.push(`| Throughput (RPS) при ${top} VUs (насичення) | ${f(bt.rps)} | ${f(at.rps)} | ${delta(bt.rps, at.rps)} |`);
    md.push(`| p95 Latency при ${top} VUs, мс | ${f(bt.p95)} | ${f(at.p95)} | ${delta(bt.p95, at.p95)} |`);
    md.push(`| p99 Latency при ${top} VUs, мс | ${f(bt.p99)} | ${f(at.p99)} | ${delta(bt.p99, at.p99)} |`);
    md.push(`| p95 / p99 при ${mid} VUs, мс | ${f(bm.p95)} / ${f(bm.p99)} | ${f(am.p95)} / ${f(am.p99)} | ${delta(bm.p95, am.p95)} / ${delta(bm.p99, am.p99)} |`);
    md.push(`| Error Rate (%), усі ступені | ${f(Math.max(...levels.map((v) => agg('before', v).errorRate)), 2)} | ${f(Math.max(...levels.map((v) => agg('after', v).errorRate)), 2)} | — |`);
    md.push(`| CPU API на запит при ${low} VUs, мс | ${f(bl.cpuMsPerReq, 3)} | ${f(al.cpuMsPerReq, 3)} | ${delta(bl.cpuMsPerReq, al.cpuMsPerReq)} |`);
    md.push(`| CPU API на запит при ${top} VUs, мс | ${f(bt.cpuMsPerReq, 3)} | ${f(at.cpuMsPerReq, 3)} | ${delta(bt.cpuMsPerReq, at.cpuMsPerReq)} |`);
    md.push(`| CPU API (на інстанс) при ${top} VUs, % | ${f(bt.apiCpu)} | ${f(at.apiCpu)} | ${delta(bt.apiCpu, at.apiCpu)} |`);
    md.push(`| RAM API (на інстанс) при ${top} VUs, МіБ | ${f(bt.apiMem, 0)} | ${f(at.apiMem, 0)} | ${delta(bt.apiMem, at.apiMem)} |`);
    if (pb && pa) {
        md.push(`| Профіль api-1 (100 VUs): CPU процесу на запит, мс | ${f(pb.cpuMsPerRequest, 3)} | ${f(pa.cpuMsPerRequest, 3)} | ${delta(pb.cpuMsPerRequest, pa.cpuMsPerRequest)} |`);
        md.push(`| Профіль api-1: зупинок GC за 30 с | ${pb.gcPauses} | ${pa.gcPauses} | ${delta(pb.gcPauses, pa.gcPauses)} |`);
        md.push(`| Профіль api-1: heap used / RSS, МіБ | ${pb.heapUsedMb} / ${pb.rssMb} | ${pa.heapUsedMb} / ${pa.rssMb} | — |`);
    }
    md.push('');
}

// ---------------------------------------------------------------- перша (послідовна) пара — для пояснення методики
if (existsSync(join(RES, 'lab9-ab-before-a.json')) && existsSync(join(RES, 'lab9-ab-after-a.json'))) {
    const [b, a] = [loadRun('lab9-ab-before-a'), loadRun('lab9-ab-after-a')];
    md.push('## Перша пара (послідовна, без чергування) — чому знадобилося чергування', '');
    md.push(
        'Перший прогін «після» виконано через ~10 хв після «до», одразу після збірки образу. Він показав гірші затримки, ' +
            'хоча профіль api-1 у той самий час показав менше CPU на запит. Черговані пари вище дали то кращий, то гірший результат. ' +
            'Причина: у закритій моделі генератор сам пригальмовує, коли система сповільнюється (Coordinated Omission), а фонові програми ' +
            'ноутбука змінюють доступний CPU між прогонами — і цей шум більший за ефект зміни. Відкрита модель (README, розд. 8) показує стабільне покращення.',
        '',
        '| VUs | RPS до / після | p95 до / після, мс | p99 до / після, мс | CPU API на запит до / після, мс |',
        '|---|---|---|---|---|',
    );
    for (const r of b) {
        const x = a.find((y) => y.vus === r.vus);
        if (x) md.push(`| ${r.vus} | ${f(r.rps)} / ${f(x.rps)} | ${f(r.p95)} / ${f(x.p95)} | ${f(r.p99)} / ${f(x.p99)} | ${f(r.cpuMsPerReq, 2)} / ${f(x.cpuMsPerReq, 2)} |`);
    }
    md.push('');
}

writeFileSync(join(ROOT, 'profiling', 'RESULTS.md'), md.join('\n'));
console.log(md.join('\n'));
