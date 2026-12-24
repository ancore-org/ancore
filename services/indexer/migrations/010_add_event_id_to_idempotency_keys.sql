-- Distinct events of the same type in one transaction must both persist (#1955).
--
-- Migration 007 keyed both event tables on (tx_hash, type, ledger_seq). Two
-- transfers of the same kind in one transaction then collapsed into one row,
-- and the second was dropped with only a log line. The RPC event id is unique
-- per event, so it becomes part of the key.
--
-- Existing rows get event_id = '' (they were ingested before ids were stored).
-- Their keys stay unique, because the old key was already unique and '' is the
-- same value for all of them. No dedupe pass is needed.

ALTER TABLE contract_events
    ADD COLUMN event_id TEXT NOT NULL DEFAULT '';

ALTER TABLE contract_events
    DROP CONSTRAINT uq_contract_events_tx_event_ledger;

ALTER TABLE contract_events
    ADD CONSTRAINT uq_contract_events_tx_event_ledger_id UNIQUE (tx_hash, event_type, ledger_seq, event_id);

ALTER TABLE account_activity
    ADD COLUMN event_id TEXT NOT NULL DEFAULT '';

ALTER TABLE account_activity
    DROP CONSTRAINT uq_account_activity_tx_type_ledger;

ALTER TABLE account_activity
    ADD CONSTRAINT uq_account_activity_tx_type_ledger_id UNIQUE (tx_hash, activity_type, ledger_seq, event_id);

INSERT INTO schema_migrations (version, name)
VALUES (10, 'add_event_id_to_idempotency_keys')
ON CONFLICT (version) DO NOTHING;
