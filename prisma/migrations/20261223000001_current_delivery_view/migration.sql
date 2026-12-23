-- The one definition of what state a delivery is in, as shown on every screen.
--
-- `severity` orders the states from "look at this first" to "nothing to see", so
-- the state of an event is simply the lowest severity among its deliveries.
CREATE VIEW current_delivery AS
SELECT delivery.*, ranked.severity, ranked.state
FROM delivery
JOIN destination ON destination.id = delivery.destination_id
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN delivery.status = 'failed' THEN 1
    WHEN delivery.status = 'set_aside' THEN 5
    WHEN delivery.status = 'delivered' AND (delivery.attempt_count > 1 OR delivery.replay_id IS NOT NULL) THEN 6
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
