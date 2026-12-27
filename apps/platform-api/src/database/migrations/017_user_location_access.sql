-- NULL means every location. Otherwise the member only sees employees of these tenant locations.
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_location_ids uuid[];

DO $user_location_access$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.users'::regclass AND conname='users_access_location_ids_check'
  ) THEN
    ALTER TABLE users ADD CONSTRAINT users_access_location_ids_check
      CHECK (access_location_ids IS NULL OR cardinality(access_location_ids) BETWEEN 1 AND 200);
  END IF;
END $user_location_access$;
