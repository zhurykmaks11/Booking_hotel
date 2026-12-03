#!/usr/bin/env bash
# Лаб. №9, п. 2.4: повторний експеримент у тотожних умовах (A/B Verification).
#
#   bash profiling/ab-test.sh before     # до оптимізації
#   bash profiling/ab-test.sh after      # після — той самий сценарій, ступені, ліміти
#   node profiling/tools/compare.mjs     # → profiling/RESULTS.md (таблиця Before vs After)
#
# Сценарій A (Read-Intensive, Лаб. №5) ступенями VUs; кластер — 3 API з лімітами
# load-tests/docker-compose.loadtest.yml, БЕЗ інспектора (profiling/docker-compose.profiling.yml не підключати).
# Паралельно кожні ~2 с знімається docker stats (CPU / RAM контейнерів).
set -euo pipefail
NAME="${1:?назва прогону: before | after}"
LEVELS="${LEVELS:-25,50,100,200,300}"
HOLD="${HOLD:-60}"
K6_CPUS="${K6_CPUS:-6}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_MOUNT="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
RES="$ROOT/load-tests/results-lab9"
mkdir -p "$RES"
NET=$(docker inspect hotel_booking_nginx --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}')
TEST="lab9-ab-$NAME-a"

echo "== A/B $NAME: сценарій A, ступені $LEVELS VUs, утримання $HOLD с"
docker exec hotel_booking_redis redis-cli FLUSHALL >/dev/null

echo "time,container,cpu,mem" > "$RES/$TEST-docker-stats.csv"
(
    while true; do
        t=$(date +%T)
        docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' | sed "s/^/$t,/" >> "$RES/$TEST-docker-stats.csv"
    done
) &
STATS=$!
trap 'kill $STATS 2>/dev/null || true' EXIT

MSYS_NO_PATHCONV=1 docker run --rm -i --network "$NET" --cpus "$K6_CPUS" \
    -v "$ROOT_MOUNT/load-tests:/scripts" -w /scripts \
    -e BASE_URL=http://nginx -e TEST_NAME="$TEST" -e RESULTS_DIR=results-lab9 \
    -e LEVELS="$LEVELS" -e HOLD="$HOLD" -e RAMP=10 -e WARMUP=30 -e THINK=0.1 \
    grafana/k6:1.0.0 run --quiet scenario-a-read.js | tee "$RES/$TEST.log"
