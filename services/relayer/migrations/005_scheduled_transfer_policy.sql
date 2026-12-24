ALTER TABLE scheduled_transfers
  ADD COLUMN IF NOT EXISTS transfer_policy JSONB;
