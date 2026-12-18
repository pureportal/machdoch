UPDATE cloud_ai_providers SET revision=revision+1,inference_revision=inference_revision+1 WHERE provider IN ('claude-code-cli','codex-cli','copilot-cli') AND NOT sign_in;
ALTER TABLE cloud_ai_providers DROP CONSTRAINT cloud_ai_providers_sign_in;
ALTER TABLE cloud_ai_providers DROP COLUMN sign_in;
ALTER TABLE cloud_ai_providers ALTER COLUMN secret DROP NOT NULL;
UPDATE cloud_ai_providers SET secret=NULL WHERE provider IN ('claude-code-cli','codex-cli','copilot-cli');
ALTER TABLE cloud_ai_providers ADD CONSTRAINT cloud_ai_providers_secret CHECK ((secret IS NULL)=(provider IN ('claude-code-cli','codex-cli','copilot-cli')));
