-- Since 2026.41 Rivian sometimes sends batteryLevel and distanceToEmpty as 0
-- for a few seconds when it has no reading (#131). The app now drops those
-- (mergeVehicleState); this removes the ones already recorded, with the same
-- rule: a recorded 0 whose previous reading was above 2% (or 10 km).
WITH "ordered" AS (
  SELECT c."vehicle_seq", c."field_id", c."at", c."num", c."import_id", f."name",
    lag(c."num") OVER (PARTITION BY c."vehicle_seq", c."field_id" ORDER BY c."at") AS "prev"
  FROM "state_changes" AS c
  JOIN "state_fields" AS f ON f."id" = c."field_id"
  WHERE f."name" IN ('batteryLevel', 'distanceToEmpty')
)
DELETE FROM "state_changes" AS c
USING "ordered" AS o
WHERE c."vehicle_seq" = o."vehicle_seq" AND c."field_id" = o."field_id" AND c."at" = o."at"
  AND o."num" = 0 AND o."import_id" IS NULL
  AND o."prev" > CASE o."name" WHEN 'batteryLevel' THEN 2 ELSE 10 END;
--> statement-breakpoint
-- Drives and charges that took a 0 from the feed: the reading held then,
-- now that the placeholders are gone. One with no earlier reading keeps its 0.
UPDATE "drives" AS d SET "start_battery" = COALESCE((
  SELECT c."num" FROM "state_changes" AS c
  WHERE c."vehicle_seq" = (SELECT "seq" FROM "vehicles" WHERE "id" = d."vehicle_id")
    AND c."field_id" = (SELECT "id" FROM "state_fields" WHERE "name" = 'batteryLevel')
    AND c."at" <= d."started_at" AND c."num" IS NOT NULL
  ORDER BY c."at" DESC LIMIT 1
), d."start_battery")
WHERE d."start_battery" = 0 AND d."import_id" IS NULL;
--> statement-breakpoint
UPDATE "drives" AS d SET "end_battery" = COALESCE((
  SELECT c."num" FROM "state_changes" AS c
  WHERE c."vehicle_seq" = (SELECT "seq" FROM "vehicles" WHERE "id" = d."vehicle_id")
    AND c."field_id" = (SELECT "id" FROM "state_fields" WHERE "name" = 'batteryLevel')
    AND c."at" <= d."ended_at" AND c."num" IS NOT NULL
  ORDER BY c."at" DESC LIMIT 1
), d."end_battery")
WHERE d."end_battery" = 0 AND d."ended_at" IS NOT NULL AND d."import_id" IS NULL;
--> statement-breakpoint
UPDATE "drives" AS d SET "start_range_km" = COALESCE((
  SELECT c."num" FROM "state_changes" AS c
  WHERE c."vehicle_seq" = (SELECT "seq" FROM "vehicles" WHERE "id" = d."vehicle_id")
    AND c."field_id" = (SELECT "id" FROM "state_fields" WHERE "name" = 'distanceToEmpty')
    AND c."at" <= d."started_at" AND c."num" IS NOT NULL
  ORDER BY c."at" DESC LIMIT 1
), d."start_range_km")
WHERE d."start_range_km" = 0 AND d."import_id" IS NULL;
--> statement-breakpoint
UPDATE "drives" AS d SET "end_range_km" = COALESCE((
  SELECT c."num" FROM "state_changes" AS c
  WHERE c."vehicle_seq" = (SELECT "seq" FROM "vehicles" WHERE "id" = d."vehicle_id")
    AND c."field_id" = (SELECT "id" FROM "state_fields" WHERE "name" = 'distanceToEmpty')
    AND c."at" <= d."ended_at" AND c."num" IS NOT NULL
  ORDER BY c."at" DESC LIMIT 1
), d."end_range_km")
WHERE d."end_range_km" = 0 AND d."ended_at" IS NOT NULL AND d."import_id" IS NULL;
--> statement-breakpoint
UPDATE "charging_sessions" AS s SET "start_soc" = COALESCE((
  SELECT c."num" FROM "state_changes" AS c
  WHERE c."vehicle_seq" = (SELECT "seq" FROM "vehicles" WHERE "id" = s."vehicle_id")
    AND c."field_id" = (SELECT "id" FROM "state_fields" WHERE "name" = 'batteryLevel')
    AND c."at" <= s."started_at" AND c."num" IS NOT NULL
  ORDER BY c."at" DESC LIMIT 1
), s."start_soc")
WHERE s."start_soc" = 0 AND s."import_id" IS NULL;
--> statement-breakpoint
UPDATE "charging_sessions" AS s SET "end_soc" = COALESCE((
  SELECT c."num" FROM "state_changes" AS c
  WHERE c."vehicle_seq" = (SELECT "seq" FROM "vehicles" WHERE "id" = s."vehicle_id")
    AND c."field_id" = (SELECT "id" FROM "state_fields" WHERE "name" = 'batteryLevel')
    AND c."at" <= s."ended_at" AND c."num" IS NOT NULL
  ORDER BY c."at" DESC LIMIT 1
), s."end_soc")
WHERE s."end_soc" = 0 AND s."ended_at" IS NOT NULL AND s."import_id" IS NULL;
