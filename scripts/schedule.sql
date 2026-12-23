-- For Relay on Vercel with a Supabase database. Run this once in Supabase's SQL
-- editor, after the first deployment. Running it again replaces what it set up.
--
-- Nothing runs on Vercel between requests, so somebody has to start the retry that is
-- due in 30 seconds. The database does it: every 5 seconds it checks whether a
-- delivery is due, and only if one is does it call Relay.

DO $$
DECLARE
  relay_url    text := 'https://YOUR-APP.vercel.app';
  relay_secret text := 'THE SAME VALUE AS CRON_SECRET ON VERCEL';
BEGIN
  IF relay_url LIKE '%YOUR-APP%' OR relay_secret LIKE 'THE SAME%' THEN
    RAISE EXCEPTION 'Fill in relay_url and relay_secret at the top of this script first.';
  END IF;
  DELETE FROM vault.secrets WHERE name IN ('relay_url', 'relay_secret');
  PERFORM vault.create_secret(rtrim(relay_url, '/'), 'relay_url');
  PERFORM vault.create_secret(relay_secret, 'relay_secret');
END
$$;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.schedule('relay-deliver', '5 seconds', $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'relay_url') || '/api/worker/run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'relay_secret')),
    timeout_milliseconds := 10000)
  WHERE public.delivery_is_due()
$$);

-- pg_cron writes a row for every run and never deletes one: 17,000 a day at this pace.
SELECT cron.schedule('relay-clear-log', '7 * * * *', $$
  DELETE FROM cron.job_run_details WHERE end_time < now() - interval '1 hour'
$$);

-- Prisma's own list of migrations. Relay's tables are already closed to Supabase's web API.
ALTER TABLE public._prisma_migrations ENABLE ROW LEVEL SECURITY;

-- To check that it works: send an event, then look at what Relay answered (202 is right).
--   SELECT created, status_code, error_msg FROM net._http_response ORDER BY created DESC LIMIT 10;
