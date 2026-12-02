# CPU-профіль: Lab 9 — before: сценарій A (100 VUs), api-1

Файл: `profiling/before/api-1.cpuprofile`. Тривалість 30.0 с, семплів 46217; main thread зайнятий 41.6% часу (решта — idle: event loop чекає I/O).

## Куди йде CPU (self time за модулями, % від зайнятого часу)

| Модуль | мс | % |
|---|---:|---:|
| V8 / native (program) | 3291 | 26.3 |
| Node.js core (node:*) | 2488 | 19.9 |
| express | 1297 | 10.4 |
| app (наш код, dist/src) | 1272 | 10.2 |
| GC (garbage collector) | 1106 | 8.9 |
| ioredis | 526 | 4.2 |
| @nestjs/core | 458 | 3.7 |
| @nestjs/common | 390 | 3.1 |
| rxjs | 381 | 3.1 |
| class-validator | 298 | 2.4 |
| qs | 243 | 1.9 |
| prom-client | 176 | 1.4 |
| content-type | 156 | 1.2 |
| class-transformer | 114 | 0.9 |
| etag | 46 | 0.4 |
| @prisma/client | 46 | 0.4 |
| cookie | 45 | 0.4 |
| validator | 29 | 0.2 |
| @nestjs/platform-express | 27 | 0.2 |
| redis-parser | 20 | 0.2 |

## Топ-25 функцій за власним часом (self time)

| Функція | Де | Модуль | мс | % |
|---|---|---|---:|---:|
| `writeUtf8String` |  | V8 / native (program) | 1262 | 10.1 |
| `(garbage collector)` |  | GC (garbage collector) | 1106 | 8.9 |
| `writev` |  | V8 / native (program) | 794 | 6.4 |
| `getOrSet` | cache/cache.service.js:66 | app: cache/cache.service | 590 | 4.7 |
| `(program)` |  | V8 / native (program) | 573 | 4.6 |
| `stringify` | express/lib/response.js:1155 | express | 369 | 3.0 |
| `(anonymous)` |  | V8 / native (program) | 190 | 1.5 |
| `read` | resilience/resilient-cache.service.js:179 | app: resilience/resilient-cache.service | 153 | 1.2 |
| `bind` | node:async_hooks:251 | Node.js core (node:*) | 152 | 1.2 |
| `match` | express/lib/router/layer.js:110 | express | 148 | 1.2 |
| `getTimestamp` | @nestjs/common/services/console-logger.service.js:122 | @nestjs/common | 145 | 1.2 |
| `setHeader` | node:_http_outgoing:700 | Node.js core (node:*) | 130 | 1.0 |
| `expressInit` | express/lib/middleware/init.js:29 | express | 122 | 1.0 |
| `runMicrotasks` |  | V8 / native (program) | 108 | 0.9 |
| `next` | express/lib/router/index.js:177 | express | 106 | 0.8 |
| `Hash` |  | V8 / native (program) | 93 | 0.7 |
| `_clearTimers` | ioredis/built/Command.js:263 | ioredis | 93 | 0.7 |
| `onwrite` | node:internal/streams/writable:617 | Node.js core (node:*) | 86 | 0.7 |
| `update` |  | V8 / native (program) | 85 | 0.7 |
| `format` | content-type/index.js:65 | content-type | 85 | 0.7 |
| `normalizeSearchParams` | cache/cache-keys.js:7 | app: cache/cache-keys | 84 | 0.7 |
| `parseQueryStringValues` | qs/lib/parse.js:60 | qs | 80 | 0.6 |
| `decode_param` | express/lib/router/layer.js:166 | express | 79 | 0.6 |
| `(anonymous)` | prom-client/lib/histogram.js:232 | prom-client | 79 | 0.6 |
| `Command` | ioredis/built/Command.js:37 | ioredis | 78 | 0.6 |

## Наш код: total time (разом з викликаними бібліотеками)

| Функція | мс | % |
|---|---:|---:|
| `getOrSet (cache/cache.service.js:66)` | 1553 | 12.4 |
| `searchCached (rooms/rooms.service.js:64)` | 1169 | 9.4 |
| `use (observability/http-observability.middleware.js:30)` | 804 | 6.4 |
| `lookup (resilience/resilient-cache.service.js:62)` | 712 | 5.7 |
| `use (database/request-context.js:22)` | 628 | 5.0 |
| `search (rooms/rooms.controller.js:33)` | 598 | 4.8 |
| `getVersion (cache/cache.service.js:95)` | 542 | 4.3 |
| `read (resilience/resilient-cache.service.js:179)` | 518 | 4.1 |
| `findOne (hotels/hotels.controller.js:32)` | 447 | 3.6 |
| `findOneCached (hotels/hotels.service.js:47)` | 412 | 3.3 |
| `(anonymous) (database/request-context.js:30)` | 407 | 3.3 |
| `getOrLoad (resilience/resilient-cache.service.js:36)` | 406 | 3.2 |
| `use (common/middleware/instance-id.middleware.js:14)` | 351 | 2.8 |
| `count (resilience/resilience-config.service.js:69)` | 322 | 2.6 |
| `fresh (resilience/resilient-cache.service.js:175)` | 320 | 2.6 |
| `use (common/middleware/synthetic-delay.middleware.js:12)` | 289 | 2.3 |
| `(anonymous) (observability/http-observability.middleware.js:35)` | 208 | 1.7 |
| `roomsSearch (cache/cache-keys.js:20)` | 208 | 1.7 |
| `intercept (observability/failure-injection.interceptor.js:15)` | 199 | 1.6 |
| `observe (observability/metrics.service.js:33)` | 173 | 1.4 |
