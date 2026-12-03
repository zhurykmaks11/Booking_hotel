#!/usr/bin/env bash
# Лаб. №9: профілювання під контрольованим навантаженням (Git Bash / Linux).
#
#   bash profiling/profile.sh before        # → profiling/before/
#   bash profiling/profile.sh after         # → profiling/after/   (після оптимізації, ті самі умови)
#
# Передумова — кластер з лімітами Лаб. №5 і api-1 з інспектором:
#   docker compose -f docker-compose.yml -f load-tests/docker-compose.loadtest.yml \
#                  -f profiling/docker-compose.profiling.yml up -d --build
#
# Що робить:
#   1. k6, сценарій A (Read-Intensive, як у Лаб. №5): розігрів → VUS віртуальних користувачів;
#   2. у фазі утримання одночасно знімає:
#        CPU-профіль api-1 (V8 sampling profiler)       → api-1.cpuprofile, api-1.svg (flame graph), api-1.md
#        метрики api-1 (GC, event loop lag, CPU процесу) → api-1-metrics.json
#        стан з'єднань PostgreSQL (пул Prisma)            → pg-activity.txt
#        CPU/RAM контейнерів                              → docker-stats.csv
#   3. топ SQL-запитів за сумарним часом (pg_stat_statements) → pg-top-queries.txt
set -euo pipefail
NAME="${1:?назва прогону: before | after}"
VUS="${VUS:-100}"
SECONDS_PROFILE="${SECONDS_PROFILE:-30}"
HOLD="${HOLD:-60}"
WARMUP="${WARMUP:-30}"
RAMP="${RAMP:-10}"
K6_CPUS="${K6_CPUS:-4}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_MOUNT="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"   # Git Bash: D:/... для docker -v
OUT="$ROOT/profiling/$NAME"
mkdir -p "$OUT" "$ROOT/load-tests/results-lab9"
NET=$(docker inspect hotel_booking_nginx --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}')
PSQL="docker exec database_primary psql -U postgres -d hotel_booking -X"

echo "== $NAME: сценарій A, $VUS VUs, профіль ${SECONDS_PROFILE} с"
$PSQL -qc "select pg_stat_statements_reset()" >/dev/null
docker exec hotel_booking_redis redis-cli FLUSHALL >/dev/null   # холодний кеш → розігрів у фазі warm-up

# 1. Навантаження (k6 у контейнері, мережа кластера, запити напряму до nginx)
MSYS_NO_PATHCONV=1 docker run --rm -i --network "$NET" --cpus "$K6_CPUS" \
    -v "$ROOT_MOUNT/load-tests:/scripts" -w /scripts \
    -e BASE_URL=http://nginx -e TEST_NAME="lab9-$NAME-a" -e RESULTS_DIR=results-lab9 \
    -e LEVELS="$VUS" -e HOLD="$HOLD" -e RAMP="$RAMP" -e WARMUP="$WARMUP" -e THINK=0.1 \
    grafana/k6:1.0.0 run --quiet scenario-a-read.js > "$OUT/k6.log" 2>&1 &
K6=$!

# 2. Чекаємо фазу утримання (+5 с на стабілізацію) і знімаємо все одночасно
sleep $((WARMUP + RAMP + 15))
echo "time,container,cpu,mem" > "$OUT/docker-stats.csv"
(
    end=$((SECONDS + SECONDS_PROFILE))
    while [ $SECONDS -lt $end ]; do
        t=$(date +%T)
        docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' | sed "s/^/$t,/" >> "$OUT/docker-stats.csv"
    done
) &
STATS=$!
(
    end=$((SECONDS + SECONDS_PROFILE))
    echo "# з'єднання застосунку з PostgreSQL кожні 2 с: active — виконує запит, idle — вільне в пулі Prisma"
    while [ $SECONDS -lt $end ]; do
        for db in database_primary database_replica; do
            echo "$(date +%T) $db $(docker exec $db psql -U postgres -d hotel_booking -XtAc \
                "select coalesce(string_agg(state || '=' || n, ' '), 'none') from (select state, count(*) n from pg_stat_activity
                 where datname = 'hotel_booking' and backend_type = 'client backend' and pid <> pg_backend_pid() group by state order by state) s")"
        done
        sleep 2
    done
) > "$OUT/pg-activity.txt" &
POOL=$!
node "$ROOT/profiling/tools/cpu-profile.mjs" --seconds "$SECONDS_PROFILE" --out "$OUT/api-1"
wait $STATS $POOL
echo "Чекаю завершення k6..."
wait $K6 || true
cp "$ROOT/load-tests/results-lab9/lab9-$NAME-a.json" "$OUT/k6-summary.json" 2>/dev/null || true

# 3. Найдорожчі SQL-запити за прогін
$PSQL -c "select calls, round(total_exec_time::numeric, 1) as total_ms, round(mean_exec_time::numeric, 3) as mean_ms, rows,
                 left(regexp_replace(query, '\s+', ' ', 'g'), 230) as query
          from pg_stat_statements where dbid = (select oid from pg_database where datname = 'hotel_booking')
          order by total_exec_time desc limit 10" > "$OUT/pg-top-queries.txt"

node "$ROOT/profiling/tools/flamegraph.mjs" "$OUT/api-1.cpuprofile" "Lab 9 — $NAME: сценарій A ($VUS VUs), api-1"
tail -25 "$OUT/k6.log"
