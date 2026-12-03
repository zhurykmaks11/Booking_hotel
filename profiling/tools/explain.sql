-- Лаб. №9, п. 2.2 (Database Diagnostics): плани виконання запитів гарячого шляху сценарію A.
-- SQL узято з pg_stat_statements (саме його генерує Prisma 6 для RoomsService.search і HotelsService.findOne).
--   docker exec -i database_primary psql -U postgres -d hotel_booking -X < profiling/tools/explain.sql > profiling/before/explain.txt
\pset pager off
\echo '=== 1. GET /rooms/search (промах кешу): номери міста без перетину з активними бронюваннями — поточні дані'
SELECT (SELECT count(*) FROM hotels) AS hotels, (SELECT count(*) FROM rooms) AS rooms, (SELECT count(*) FROM bookings) AS bookings;

EXPLAIN (ANALYZE, BUFFERS)
SELECT "public"."rooms"."id", "public"."rooms"."hotelId", "public"."rooms"."roomNumber", "public"."rooms"."type"::text,
       "public"."rooms"."pricePerNight", "public"."rooms"."capacity", "public"."rooms"."createdAt"
FROM "public"."rooms" LEFT JOIN "public"."hotels" AS "j0" ON ("j0"."id") = ("public"."rooms"."hotelId")
WHERE ("public"."rooms"."capacity" >= 1 AND ("j0"."city" = 'Kyiv' AND ("j0"."id" IS NOT NULL))
   AND NOT EXISTS (SELECT "t1"."roomId" FROM "public"."bookings" AS "t1"
                   WHERE ("t1"."status" IN ('PENDING', 'CONFIRMED') AND "t1"."checkInDate" < '2031-01-09' AND "t1"."checkOutDate" > '2031-01-06'
                          AND ("public"."rooms"."id") = ("t1"."roomId") AND "t1"."roomId" IS NOT NULL)))
OFFSET 0;

\echo '=== 2. Той самий запит на більшому обсязі: +20 000 бронювань (у транзакції з ROLLBACK — дані не змінюються)'
\echo '    Перевірка індексного покриття: NOT EXISTS має йти по індексу bookings(roomId, checkInDate, checkOutDate), а не Seq Scan'
BEGIN;
INSERT INTO bookings (id, "roomId", "guestId", "checkInDate", "checkOutDate", status, "totalPrice")
SELECT gen_random_uuid(), r.id, 'explain-guest', d, d + interval '3 days',
       (ARRAY['PENDING', 'CONFIRMED', 'CANCELLED']::"BookingStatus"[])[1 + (g % 3)], 2700
FROM rooms r
CROSS JOIN generate_series(1, 100) g
CROSS JOIN LATERAL (SELECT timestamp '2030-01-01' + (g * 7) * interval '1 day' AS d) dd;
ANALYZE bookings;
EXPLAIN (ANALYZE, BUFFERS)
SELECT "public"."rooms"."id", "public"."rooms"."hotelId", "public"."rooms"."roomNumber", "public"."rooms"."type"::text,
       "public"."rooms"."pricePerNight", "public"."rooms"."capacity", "public"."rooms"."createdAt"
FROM "public"."rooms" LEFT JOIN "public"."hotels" AS "j0" ON ("j0"."id") = ("public"."rooms"."hotelId")
WHERE ("public"."rooms"."capacity" >= 1 AND ("j0"."city" = 'Kyiv' AND ("j0"."id" IS NOT NULL))
   AND NOT EXISTS (SELECT "t1"."roomId" FROM "public"."bookings" AS "t1"
                   WHERE ("t1"."status" IN ('PENDING', 'CONFIRMED') AND "t1"."checkInDate" < '2031-01-09' AND "t1"."checkOutDate" > '2031-01-06'
                          AND ("public"."rooms"."id") = ("t1"."roomId") AND "t1"."roomId" IS NOT NULL)))
OFFSET 0;
ROLLBACK;

\echo '=== 3. GET /hotels/:id (промах кешу): готель + його номери (Prisma робить два запити)'
SELECT id AS hotel_id FROM hotels ORDER BY id LIMIT 1 \gset
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM hotels WHERE id = :'hotel_id' LIMIT 1;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM rooms WHERE "hotelId" IN (:'hotel_id');

\echo '=== 4. Найдорожчі запити за останній прогін (pg_stat_statements)'
SELECT calls, round(total_exec_time::numeric, 1) AS total_ms, round(mean_exec_time::numeric, 3) AS mean_ms,
       left(regexp_replace(query, '\s+', ' ', 'g'), 120) AS query
FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = 'hotel_booking')
ORDER BY total_exec_time DESC LIMIT 5;
