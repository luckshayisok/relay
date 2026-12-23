-- Some hosts, Supabase among them, also offer every table in `public` through a web
-- API of their own. Relay doesn't use it. With row security on and no policies, that
-- API finds nothing. Relay owns the tables, so none of this applies to Relay itself.
ALTER TABLE event ENABLE ROW LEVEL SECURITY;
ALTER TABLE destination ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE replay ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident ENABLE ROW LEVEL SECURITY;
ALTER TABLE simulated_receipt ENABLE ROW LEVEL SECURITY;

-- A view reads with the rights of its owner unless told otherwise.
ALTER VIEW current_delivery SET (security_invoker = true);
