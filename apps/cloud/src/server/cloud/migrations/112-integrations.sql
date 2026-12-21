DROP TABLE cloud_agent_mcp_connectors;

ALTER TABLE cloud_automations
  DROP COLUMN webhook_hash,
  ADD COLUMN webhook_receiver uuid UNIQUE,
  ADD COLUMN webhook_secret bytea,
  ADD COLUMN webhook_subscription jsonb,
  ADD COLUMN recipe_id text,
  ADD CONSTRAINT cloud_automations_webhook_secret CHECK ((webhook_receiver IS NULL) = (webhook_secret IS NULL));

CREATE UNIQUE INDEX cloud_automations_recipe ON cloud_automations(organization_id,recipe_id) WHERE recipe_id IS NOT NULL;

UPDATE cloud_automations SET trigger = trigger || '{"source":null}'::jsonb WHERE trigger_kind='webhook';
