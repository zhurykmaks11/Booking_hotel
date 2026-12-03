# CPU-профіль: Lab 9 — after: сценарій A (100 VUs), api-1

Файл: `profiling/after/api-1.cpuprofile`. Тривалість 30.0 с, семплів 46462; main thread зайнятий 36.7% часу (решта — idle: event loop чекає I/O).

## Куди йде CPU (self time за модулями, % від зайнятого часу)

| Модуль | мс | % |
|---|---:|---:|
| V8 / native (program) | 3072 | 27.9 |
| Node.js core (node:*) | 2209 | 20.0 |
| GC (garbage collector) | 1070 | 9.7 |
| express | 1030 | 9.3 |
| app (наш код, dist/src) | 663 | 6.0 |
| ioredis | 540 | 4.9 |
| @nestjs/core | 506 | 4.6 |
| class-validator | 392 | 3.6 |
| rxjs | 311 | 2.8 |
| @nestjs/common | 281 | 2.5 |
| qs | 243 | 2.2 |
| prom-client | 180 | 1.6 |
| content-type | 117 | 1.1 |
| class-transformer | 110 | 1.0 |
| etag | 49 | 0.4 |
| @prisma/client | 48 | 0.4 |
| cookie | 45 | 0.4 |
| redis-parser | 30 | 0.3 |
| validator | 28 | 0.3 |
| parseurl | 26 | 0.2 |

## Топ-25 функцій за власним часом (self time)

| Функція | Де | Модуль | мс | % |
|---|---|---|---:|---:|
| `writeUtf8String` |  | V8 / native (program) | 1238 | 11.2 |
| `(garbage collector)` |  | GC (garbage collector) | 1070 | 9.7 |
| `writev` |  | V8 / native (program) | 662 | 6.0 |
| `(program)` |  | V8 / native (program) | 526 | 4.8 |
| `(anonymous)` |  | V8 / native (program) | 175 | 1.6 |
| `next` | express/lib/router/index.js:177 | express | 172 | 1.6 |
| `expressInit` | express/lib/middleware/init.js:29 | express | 172 | 1.6 |
| `read` | resilience/resilient-cache.service.js:179 | app: resilience/resilient-cache.service | 150 | 1.4 |
| `(anonymous)` | ioredis/built/utils/Commander.js:74 | ioredis | 136 | 1.2 |
| `match` | express/lib/router/layer.js:110 | express | 134 | 1.2 |
| `bind` | node:async_hooks:251 | Node.js core (node:*) | 133 | 1.2 |
| `getTargetValidationMetadatas` | class-validator/cjs/metadata/MetadataStorage.js:69 | class-validator | 116 | 1.1 |
| `runMicrotasks` |  | V8 / native (program) | 110 | 1.0 |
| `getTimestamp` | @nestjs/common/services/console-logger.service.js:122 | @nestjs/common | 109 | 1.0 |
| `setHeader` | node:_http_outgoing:700 | Node.js core (node:*) | 102 | 0.9 |
| `_addHeaderLine` | node:_http_incoming:453 | Node.js core (node:*) | 95 | 0.9 |
| `normalizeSearchParams` | cache/cache-keys.js:7 | app: cache/cache-keys | 94 | 0.8 |
| `sendCommand` | ioredis/built/Redis.js:338 | ioredis | 92 | 0.8 |
| `Hash` |  | V8 / native (program) | 88 | 0.8 |
| `update` |  | V8 / native (program) | 85 | 0.8 |
| `(anonymous)` | prom-client/lib/histogram.js:232 | prom-client | 78 | 0.7 |
| `_clearTimers` | ioredis/built/Command.js:263 | ioredis | 72 | 0.7 |
| `stringify` | express/lib/response.js:1155 | express | 72 | 0.7 |
| `parse` | content-type/index.js:106 | content-type | 70 | 0.6 |
| `handle` | @nestjs/core/interceptors/interceptors-consumer.js:21 | @nestjs/core | 70 | 0.6 |

## Наш код: total time (разом з викликаними бібліотеками)

| Функція | мс | % |
|---|---:|---:|
| `searchCached (rooms/rooms.service.js:64)` | 1213 | 11.0 |
| `getOrSetJson (cache/cache.service.js:67)` | 959 | 8.7 |
| `use (observability/http-observability.middleware.js:30)` | 809 | 7.3 |
| `use (database/request-context.js:22)` | 649 | 5.9 |
| `lookup (resilience/resilient-cache.service.js:62)` | 632 | 5.7 |
| `search (rooms/rooms.controller.js:33)` | 621 | 5.6 |
| `getVersion (cache/cache.service.js:96)` | 526 | 4.8 |
| `read (resilience/resilient-cache.service.js:179)` | 467 | 4.2 |
| `(anonymous) (database/request-context.js:30)` | 442 | 4.0 |
| `use (common/middleware/instance-id.middleware.js:14)` | 391 | 3.5 |
| `findOne (hotels/hotels.controller.js:32)` | 379 | 3.4 |
| `findOneCached (hotels/hotels.service.js:47)` | 352 | 3.2 |
| `getOrLoad (resilience/resilient-cache.service.js:36)` | 345 | 3.1 |
| `use (common/middleware/synthetic-delay.middleware.js:12)` | 328 | 3.0 |
| `fresh (resilience/resilient-cache.service.js:175)` | 296 | 2.7 |
| `count (resilience/resilience-config.service.js:69)` | 295 | 2.7 |
| `intercept (observability/failure-injection.interceptor.js:15)` | 244 | 2.2 |
| `roomsSearch (cache/cache-keys.js:20)` | 216 | 2.0 |
| `(anonymous) (observability/http-observability.middleware.js:35)` | 211 | 1.9 |
| `observe (observability/metrics.service.js:33)` | 178 | 1.6 |
