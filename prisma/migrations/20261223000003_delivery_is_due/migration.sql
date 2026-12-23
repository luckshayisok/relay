-- Is there a delivery a worker could take right now? Cheap enough to ask every few
-- seconds, so nothing has to call Relay when there is no work (scripts/schedule.sql).
-- "Could take" means the same here as in src/server/delivery/claim.ts.
CREATE FUNCTION delivery_is_due() RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT EXISTS (
    SELECT FROM destination
    WHERE paused_at IS NULL
      AND EXISTS (SELECT FROM delivery
                  WHERE destination_id = destination.id
                    AND ((status = 'pending' AND next_attempt_at <= now())
                      OR (status = 'delivering' AND lease_until <= now())))
      AND max_in_flight > (SELECT count(*) FROM delivery
                           WHERE destination_id = destination.id AND status = 'delivering' AND lease_until > now())
  )
$$;
