// Лаб. №9: зняття CPU-профілю з працюючого інстансу API під навантаженням.
//
// Профайлер V8 (Sampling Profiler) — аналог async-profiler / pprof для Node.js: процес запущено з --inspect,
// скрипт підключається до нього ззовні через Inspector Protocol (WebSocket) і кожні --interval мкс
// записує поточний стек викликів. Код застосунку для цього не змінюється.
// Результат — .cpuprofile (відкривається в Chrome DevTools → Performance або на speedscope.app)
// і знімок метрик /metrics до/після (DevOps Лаб. №7): частка часу в GC, затримка event loop, heap.
//
//   node profiling/tools/cpu-profile.mjs --seconds 30 --out profiling/before/api-1
//     --inspector http://127.0.0.1:9229   (порт інспектора api-1, profiling/docker-compose.profiling.yml)
//     --metrics   http://127.0.0.1:3001/metrics
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const args = Object.fromEntries(
    process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const INSPECTOR = args.inspector ?? 'http://127.0.0.1:9229';
const METRICS = args.metrics ?? 'http://127.0.0.1:3001/metrics';
const SECONDS = Number(args.seconds ?? 30);
const INTERVAL_US = Number(args.interval ?? 500);
const OUT = args.out ?? 'profiling/api-1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Метрики prom-client у вигляді { 'name{labels}': value }. */
async function scrape() {
    const text = await (await fetch(METRICS)).text();
    const out = {};
    for (const line of text.split('\n')) {
        if (!line || line.startsWith('#')) continue;
        const i = line.lastIndexOf(' ');
        out[line.slice(0, i)] = Number(line.slice(i + 1));
    }
    return out;
}

const sum = (m, prefix) =>
    Object.entries(m)
        .filter(([k]) => k === prefix || k.startsWith(`${prefix}{`))
        .reduce((acc, [, v]) => acc + v, 0);

async function main() {
    const [target] = await (await fetch(`${INSPECTOR}/json/list`)).json();
    const wsUrl = target.webSocketDebuggerUrl.replace('0.0.0.0', new URL(INSPECTOR).host.split(':')[0]);
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = reject;
    });

    let seq = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
        }
    };
    const send = (method, params = {}) =>
        new Promise((resolve, reject) => {
            const id = ++seq;
            pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
            ws.send(JSON.stringify({ id, method, params }));
        });

    const before = await scrape();
    const t0 = Date.now();
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: INTERVAL_US });
    await send('Profiler.start');
    console.log(`Профілювання ${SECONDS} с (інтервал ${INTERVAL_US} мкс): ${target.title}`);
    await sleep(SECONDS * 1000);
    const { profile } = await send('Profiler.stop');
    const wall = (Date.now() - t0) / 1000;
    const after = await scrape();
    ws.close();

    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(`${OUT}.cpuprofile`, JSON.stringify(profile));

    // GC: prom-client рахує тривалість кожної зупинки збирача сміття (nodejs_gc_duration_seconds)
    const gcSec = sum(after, 'nodejs_gc_duration_seconds_sum') - sum(before, 'nodejs_gc_duration_seconds_sum');
    const gcCount = sum(after, 'nodejs_gc_duration_seconds_count') - sum(before, 'nodejs_gc_duration_seconds_count');
    const cpuSec = after.process_cpu_seconds_total - before.process_cpu_seconds_total;
    const reqs = sum(after, 'http_requests_total') - sum(before, 'http_requests_total');
    const metrics = {
        windowSec: Number(wall.toFixed(1)),
        requests: reqs,
        rps: Number((reqs / wall).toFixed(1)),
        processCpuPercent: Number(((cpuSec / wall) * 100).toFixed(1)),
        cpuMsPerRequest: Number(((cpuSec * 1000) / reqs).toFixed(3)),
        gcPercentOfWall: Number(((gcSec / wall) * 100).toFixed(2)),
        gcPauses: gcCount,
        eventLoopLagP50Ms: Number((after.nodejs_eventloop_lag_p50_seconds * 1000).toFixed(2)),
        eventLoopLagP99Ms: Number((after.nodejs_eventloop_lag_p99_seconds * 1000).toFixed(2)),
        heapUsedMb: Number((sum(after, 'nodejs_heap_size_used_bytes') / 2 ** 20).toFixed(1)),
        rssMb: Number((after.process_resident_memory_bytes / 2 ** 20).toFixed(1)),
    };
    writeFileSync(`${OUT}-metrics.json`, JSON.stringify(metrics, null, 2));
    console.log(`Збережено ${OUT}.cpuprofile і ${OUT}-metrics.json`);
    console.table(metrics);
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
