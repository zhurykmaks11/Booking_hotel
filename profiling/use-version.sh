#!/usr/bin/env bash
# Лаб. №9: перемикання API між версією ДО і ПІСЛЯ оптимізації за ~20 с (для чергування A/B-прогонів і демо).
#
#   bash profiling/use-version.sh before   # код до оптимізації (коміт BEFORE_REF, за замовчуванням 7b44e0d)
#   bash profiling/use-version.sh after    # поточний код робочої папки
#
# Образи збираються один раз (booking-api:lab9-before / lab9-after), далі лише перетегування і перестворення
# контейнерів api-1..3 з тими самими лімітами (load-tests/docker-compose.loadtest.yml), без інспектора.
set -euo pipefail
V="${1:?before | after}"
BEFORE_REF="${BEFORE_REF:-7b44e0d}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ -z "$(docker images -q "booking-api:lab9-$V")" ] || [ "${REBUILD:-0}" = 1 ]; then
    echo "Збірка booking-api:lab9-$V ..."
    if [ "$V" = before ]; then
        git archive "$BEFORE_REF" | docker build -q -t booking-api:lab9-before -
    else
        docker build -q -t booking-api:lab9-after .
    fi
fi
for i in 1 2 3; do docker tag "booking-api:lab9-$V" "backend-api-$i"; done
docker compose -f docker-compose.yml -f load-tests/docker-compose.loadtest.yml up -d --no-deps --force-recreate api-1 api-2 api-3 >/dev/null 2>&1
for _ in $(seq 1 60); do
    ok=0
    for i in 1 2 3; do
        docker exec "hotel_booking_api_$i" wget -qO- http://localhost:3000/health >/dev/null 2>&1 && ok=$((ok + 1))
    done
    [ "$ok" = 3 ] && break
    sleep 2
done
docker exec hotel_booking_nginx nginx -s reload >/dev/null 2>&1   # nginx заново резолвить IP перестворених контейнерів
echo "API: версія $V ($(docker inspect hotel_booking_api_1 --format '{{.Image}}' | cut -c8-19))"
