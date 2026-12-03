import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';


export type CacheStatus = 'HIT' | 'MISS' | 'BYPASS';

/** Серіалізація як у Express res.json (той самий JSON.stringify); undefined → null, щоб тіло завжди було валідним JSON. */
const toJson = (value: unknown): string => JSON.stringify(value) ?? 'null';

export interface CacheJsonResult {
    /** Тіло відповіді — готовий JSON: рядок з Redis як є (HIT) або щойно серіалізований результат loader-а. */
    json: string;
    cache: CacheStatus;
    key: string;
}

export interface CacheStats {
    redis: 'CONNECTED' | 'DISCONNECTED' | 'DISABLED';
    hits: number;
    misses: number;
    bypasses: number;
    invalidations: number;
}

@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger('Cache');
    private client: Redis | null = null;
    private lastErrorLogAt = 0;

    private readonly stats = { hits: 0, misses: 0, bypasses: 0, invalidations: 0 };

    constructor() {
        const url = process.env.REDIS_URL;
        if (!url) {
            this.logger.warn('REDIS_URL не задано — кешування вимкнено, усі запити йдуть у БД');
            return;
        }

        this.client = new Redis(url, {
            connectTimeout: 1000,
            commandTimeout: 300,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            retryStrategy: (times: number) => Math.min(times * 200, 2000),
        });

        this.client.on('ready', () => this.logger.log(`Redis підключено (${url})`));
        this.client.on('error', (err: Error) => this.logRedisError('з\'єднання', err));
    }

    async onModuleInit() {
        // Коротко чекаємо на підключення, щоб перші запити після старту вже йшли через кеш.
        // Якщо Redis недоступний — застосунок стартує все одно (graceful degradation).
        await this.whenReady(1000);
    }

    async onModuleDestroy() {
        this.client?.disconnect();
    }

    get isReady(): boolean {
        return this.client?.status === 'ready';
    }

    /** Клієнт Redis, якщо він підключений (Лаб. №8: блокування, конфігурація і лічильники стійкості). */
    get redis(): Redis | null {
        return this.isReady ? this.client : null;
    }

    /** Чекає на підключення до Redis не довше timeoutMs. Ніколи не кидає помилку. */
    whenReady(timeoutMs: number): Promise<boolean> {
        const client = this.client;
        if (!client) return Promise.resolve(false);
        if (client.status === 'ready') return Promise.resolve(true);

        return new Promise((resolve) => {
            const onReady = () => {
                clearTimeout(timer);
                resolve(true);
            };
            const timer = setTimeout(() => {
                client.off('ready', onReady);
                resolve(false);
            }, timeoutMs);
            client.once('ready', onReady);
        });
    }


    /**
     * Cache-Aside, що повертає вже серіалізований JSON (тіло HTTP-відповіді).
     * loader заповнює кеш (MISS), bypassLoader читає, коли Redis недоступний (BYPASS).
     * Лаб. №6: кеш заповнюється з Primary — інакше відстала Replica «отруїла» б кеш застарілими
     * даними на весь TTL; без кешу достатньо eventual-читання з Replica.
     *
     * Лаб. №9 (profiling/README.md): у Redis значення і так лежить JSON-рядком. Раніше HIT розбирав його
     * (JSON.parse) у дерево об'єктів, а Express одразу серіалізував те саме дерево назад (JSON.stringify) —
     * подвійна серіалізація ~15 КБ на кожен пошук і тимчасові об'єкти для GC. Тепер HIT віддає рядок як є,
     * а MISS серіалізує результат один раз — той самий рядок іде і в Redis, і у відповідь.
     */
    async getOrSetJson<T>(
        key: string,
        ttl: { base: number; jitter: number },
        loader: () => Promise<T>,
        bypassLoader: () => Promise<T> = loader,
    ): Promise<CacheJsonResult> {
        if (!this.client || !this.isReady) {
            return this.bypass(key, bypassLoader);
        }

        let cached: string | null;
        try {
            cached = await this.client.get(key);
        } catch (err) {
            this.logRedisError('GET', err as Error);
            return this.bypass(key, bypassLoader);
        }

        if (cached !== null) {
            this.stats.hits++;
            this.logger.log(`HIT ${key}`);
            return { json: cached, cache: 'HIT', key };
        }

        const json = toJson(await loader());
        this.stats.misses++;
        const ttlSec = ttl.base + Math.floor(Math.random() * (ttl.jitter + 1));

        try {
            await this.client.set(key, json, 'EX', ttlSec);
            this.logger.log(`MISS ${key} → збережено на ${ttlSec}s`);
        } catch (err) {
            this.logRedisError('SET', err as Error);
        }

        return { json, cache: 'MISS', key };
    }

    /** Поточна версія («покоління») для групи ключів; 0, якщо ключа ще немає або Redis недоступний. */
    async getVersion(key: string): Promise<number> {
        if (!this.client || !this.isReady) return 0;
        try {
            return Number(await this.client.get(key)) || 0;
        } catch (err) {
            this.logRedisError('GET', err as Error);
            return 0;
        }
    }

    /** Інвалідація конкретних ключів (п. 2.5). */
    async invalidate(...keys: string[]): Promise<void> {
        if (!this.client || !this.isReady || keys.length === 0) return;
        try {
            await this.client.del(...keys);
            this.stats.invalidations += keys.length;
            this.logger.log(`INVALIDATE ${keys.join(', ')}`);
        } catch (err) {
            this.logRedisError('DEL', err as Error);
        }
    }

    /**
     * Інвалідація цілої групи ключів через збільшення версії: усі ключі зі старою
     * версією більше ніколи не читаються, а Redis прибере їх за TTL. Не потрібно
     * перебирати ключі через KEYS/SCAN, тому операція O(1).
     */
    async bumpVersion(key: string): Promise<void> {
        if (!this.client || !this.isReady) return;
        try {
            const version = await this.client.incr(key);
            this.stats.invalidations++;
            this.logger.log(`INVALIDATE ${key} → v${version}`);
        } catch (err) {
            this.logRedisError('INCR', err as Error);
        }
    }

    /** Короткоживучий прапорець з TTL у мілісекундах (Sticky Routing, Лаб. №6). */
    async setFlag(key: string, ttlMs: number): Promise<void> {
        if (!this.client || !this.isReady) return;
        try {
            await this.client.set(key, '1', 'PX', ttlMs);
        } catch (err) {
            this.logRedisError('SET', err as Error);
        }
    }

    /** true / false — чи встановлено прапорець; null — Redis недоступний (стан невідомий). */
    async hasFlag(key: string): Promise<boolean | null> {
        if (!this.client || !this.isReady) return null;
        try {
            return (await this.client.exists(key)) === 1;
        } catch (err) {
            this.logRedisError('EXISTS', err as Error);
            return null;
        }
    }

    getStats(): CacheStats {
        let redis: CacheStats['redis'] = 'DISABLED';
        if (this.client) redis = this.isReady ? 'CONNECTED' : 'DISCONNECTED';
        return { redis, ...this.stats };
    }

    private async bypass<T>(key: string, loader: () => Promise<T>): Promise<CacheJsonResult> {
        const json = toJson(await loader());
        this.stats.bypasses++;
        this.logger.warn(`BYPASS ${key} (Redis недоступний — читання напряму з БД)`);
        return { json, cache: 'BYPASS', key };
    }

    /** Логуємо помилки Redis не частіше ніж раз на 10 с, щоб не засмічувати лог під час відмови. */
    private logRedisError(operation: string, err: Error) {
        const now = Date.now();
        if (now - this.lastErrorLogAt > 10_000) {
            this.lastErrorLogAt = now;
            this.logger.warn(`Redis ${operation}: ${err.message}`);
        }
    }
}
