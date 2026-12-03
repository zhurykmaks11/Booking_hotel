// Лаб. №9, п. 2.4: k6-сценарій для A/B з ВІДКРИТОЮ моделлю навантаження (profiling/ab-fixed.sh).
//
// Відкрита модель (constant-arrival-rate): запити йдуть за розкладом незалежно від відповідей. На відміну від
// ступенів VUs (закрита модель, Лаб. №5), повільна система не «пригальмовує» генератор, тож хвіст затримок не
// ховається (Coordinated Omission) і дві версії порівнюються за ОДНАКОВОЇ пропускної здатності.
//   MODE=mix    — сценарій A через nginx: 60% GET /rooms/search (300 ключів), 40% GET /hotels/:id
//   MODE=search — лише пошук (100 ключів) напряму в один інстанс TARGET (без nginx)
//   RATE — запитів/с (відкрита модель); VUS — замість RATE: стільки VU без пауз (до насичення інстансу)
import http from 'k6/http';
import { check } from 'k6';

const MODE = __ENV.MODE || 'mix';
const RATE = Number(__ENV.RATE || 2000);
const VUS = Number(__ENV.VUS || 0);
const DUR = __ENV.DUR || '30s';
const BASE = `http://${__ENV.TARGET || (MODE === 'mix' ? 'nginx' : 'api-1:3000')}`;
const CITIES = ['Kyiv', 'Lviv', 'Odesa', 'Kharkiv', 'Chernivtsi'];
const WINDOWS = MODE === 'mix' ? 30 : 10;

export const options = {
    scenarios: VUS
        ? { s: { executor: 'constant-vus', vus: VUS, duration: DUR } }
        : { s: { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: DUR, preAllocatedVUs: 200, maxVUs: 1500 } },
    summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
    if (MODE !== 'mix') return { hotels: [] };
    return { hotels: http.get(`${BASE}/hotels`).json().filter((h) => h.name.startsWith('LT Hotel')).map((h) => h.id) };
}

function searchUrl() {
    const d = new Date(Date.UTC(2031, 0, 6 + 7 * Math.floor(Math.random() * WINDOWS)));
    const checkIn = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 3);
    const city = CITIES[Math.floor(Math.random() * CITIES.length)];
    return `${BASE}/rooms/search?city=${city}&checkIn=${checkIn}&checkOut=${d.toISOString().slice(0, 10)}&guests=${1 + Math.floor(Math.random() * 2)}`;
}

export default function (data) {
    const res =
        MODE === 'search' || Math.random() < 0.6
            ? http.get(searchUrl())
            : http.get(`${BASE}/hotels/${data.hotels[Math.floor(Math.random() * data.hotels.length)]}`);
    check(res, { '200': (r) => r.status === 200 });
}

export function handleSummary(data) {
    const d = data.metrics.http_req_duration.values;
    const seconds = parseInt(DUR, 10);
    const count = data.metrics.http_reqs.values.count;
    const dropped = data.metrics.dropped_iterations ? data.metrics.dropped_iterations.values.count : 0;
    return {
        stdout:
            `k6 ${VUS ? `vus=${VUS}` : `rate=${RATE}`} rps=${(count / seconds).toFixed(0)} dropped=${dropped} reqs=${count} ` +
            `p50=${d.med.toFixed(2)} p95=${d['p(95)'].toFixed(2)} p99=${d['p(99)'].toFixed(2)} max=${d.max.toFixed(1)} ` +
            `ok=${(data.metrics.checks.values.rate * 100).toFixed(2)}%\n`,
    };
}
