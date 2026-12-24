-- Allow scheduled transfers to record a terminal failed status and the last failure reason.
ALTER TABLE scheduled_transfers
  DROP CONSTRAINT IF EXISTS scheduled_transfers_status_check;

ALTER TABLE scheduled_transfers
  ADD CONSTRAINT scheduled_transfers_status_check
  CHECK (status IN ('active', 'paused', 'cancelled', 'completed', 'failed'));

ALTER TABLE scheduled_transfers
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;
