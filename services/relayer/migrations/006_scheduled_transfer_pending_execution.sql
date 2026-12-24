-- Record in-flight pending executions (with their nonce) before relay submission so
-- a post-relay bookkeeping failure or process restart cannot re-execute the transfer.
ALTER TABLE scheduled_transfer_executions
  DROP CONSTRAINT IF EXISTS scheduled_transfer_executions_outcome_check;

ALTER TABLE scheduled_transfer_executions
  ADD CONSTRAINT scheduled_transfer_executions_outcome_check
  CHECK (outcome IN ('pending', 'success', 'failed'));

ALTER TABLE scheduled_transfer_executions
  ADD COLUMN IF NOT EXISTS nonce INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ste_one_pending_per_transfer
  ON scheduled_transfer_executions (scheduled_transfer_id)
  WHERE outcome = 'pending';
