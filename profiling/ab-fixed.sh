#!/usr/bin/env bash
# Лаб. №9, п. 2.4: A/B-прогін з фіксованою частотою запитів (відкрита модель) — основне порівняння «до / після».
#
#   bash profiling/ab-fixed.sh before | after                  # сценарій A через nginx, 2000 RPS, 30 с
#   RATE=3000 bash profiling/ab-fixed.sh before | after        # перевантаження: скільки RPS система реально встигає
#   MODE=search RATE=500 bash profiling/ab-fixed.sh ...        # лише пошук, напряму в api-1 (без nginx)
#   MODE=search VUS=64 bash profiling/ab-fixed.sh ...          # пошук на одному інстансі до насичення
#
# Версії чергуються вручну: before → after → before → after → ... (дрейф середовища ноутбука однаково
# впливає на обидві). Перед прогоном: перемикання версії (use-version.sh), FLUSHALL Redis, розігрів 15 с.
# CPU на запит рахується з лічильників самих процесів (process_cpu_seconds_total / http_requests_total з /metrics,
# DevOps Лаб. №7), а не з docker stats. Рядок результату дописується в profiling/ab/<MODE>-<RATE|VUS>.txt
set -euo pipefail
V="${1:?before | after}"
MODE="${MODE:-mix}"
RATE="${RATE:-$([ "$MODE" = mix ] && echo 2000 || echo 500)}"
VUS="${VUS:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
OUT="${OUT:-profiling/ab/$MODE-$([ -n "$VUS" ] && echo "${VUS}vus" || echo "${RATE}rps").txt}"
mkdir -p profiling/ab

bash profiling/use-version.sh "$V" >/dev/null
docker exec hotel_booking_redis redis-cli FLUSHALL >/dev/null
NET=$(docker inspect hotel_booking_nginx --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}')
INSTANCES=$([ "$MODE" = mix ] && echo "1 2 3" || echo "1")

k6run() { # k6run <rate> <duration> [vus]
    MSYS_NO_PATHCONV=1 docker run --rm -i --network "$NET" --cpus 6 \
        -e MODE="$MODE" -e RATE="$1" -e DUR="$2" -e VUS="${3:-}" \
        grafana/k6:1.0.0 run --quiet - < profiling/tools/fixed-rate.js 2>&1 | grep '^k6 ' || true
}
# Сума лічильників інстансів: CPU процесу, запити, тривалість обробки (усі маршрути), GC
scrape() {
    for i in $INSTANCES; do docker exec "hotel_booking_api_$i" wget -qO- http://localhost:3000/metrics; done | awk '
        /^process_cpu_seconds_total /            { cpu += $2 }
        /^http_requests_total/                   { n += $2 }
        /^http_request_duration_seconds_sum/     { dur += $2 }
        /^nodejs_gc_duration_seconds_sum/        { gc += $2 }
        END { printf "%s %s %s %s\n", cpu, n, dur, gc }'
}

k6run "$([ "$MODE" = mix ] && echo 1000 || echo 200)" 15s >/dev/null   # розігрів: кеш Redis і JIT
read -r c0 n0 d0 g0 <<<"$(scrape)"
K6=$(k6run "$RATE" 30s "$VUS")
read -r c1 n1 d1 g1 <<<"$(scrape)"

LINE=$(awk -v v="$V" -v c0="$c0" -v n0="$n0" -v d0="$d0" -v g0="$g0" -v c1="$c1" -v n1="$n1" -v d1="$d1" -v g1="$g1" 'BEGIN {
    n = n1 - n0
    printf "%-6s reqs=%d cpu_ms/req=%.3f cpu_cores=%.2f app_mean_ms=%.3f gc_ms/req=%.3f", v, n, (c1-c0)*1000/n, (c1-c0)/30, (d1-d0)*1000/n, (g1-g0)*1000/n
}')
echo "$LINE | $K6" | tee -a "$OUT"
