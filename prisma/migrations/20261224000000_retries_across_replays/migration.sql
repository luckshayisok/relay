-- "Recovered" means that an event got to an app after a try that had failed. Any replay
-- used to count, even one to an app that got the event for the first time.
--
-- `retries` follows the same rule: the tries that were made because one before had
-- failed, no matter whether Relay made them or a person asked for them.
--
-- Replacing a view also resets its settings, so `security_invoker` is repeated here.
CREATE OR REPLACE VIEW current_delivery WITH (security_invoker = true) AS
SELECT delivery.*, ranked.severity, ranked.state, tried.retries
FROM delivery
JOIN destination ON destination.id = delivery.destination_id
CROSS JOIN LATERAL (
  SELECT greatest(delivery.attempt_count - 1, 0) + CASE WHEN delivery.replay_id IS NULL THEN 0 ELSE (
    SELECT coalesce(sum(greatest(replaced.attempt_count - 1, 0) + (replaced.status <> 'delivered')::int), 0)::int
    FROM delivery replaced
    WHERE replaced.event_id = delivery.event_id
      AND replaced.destination_id = delivery.destination_id
      AND replaced.superseded_at IS NOT NULL
  ) END AS retries
) tried
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN delivery.status = 'failed' THEN 1
    WHEN delivery.status = 'set_aside' THEN 5
    WHEN delivery.status = 'delivered' AND tried.retries > 0 THEN 6
    WHEN delivery.status = 'delivered' THEN 7
    WHEN delivery.status = 'pending' AND destination.paused_at IS NOT NULL THEN 4
    -- The count includes a try that is in the air right now.
    WHEN delivery.attempt_count > (delivery.status = 'delivering')::int THEN 2
    ELSE 3
  END AS severity
) picked
CROSS JOIN LATERAL (
  SELECT picked.severity,
         (ARRAY['needs_you', 'retrying', 'sending', 'held', 'set_aside', 'recovered', 'delivered'])[picked.severity] AS state
) ranked
WHERE delivery.superseded_at IS NULL;
