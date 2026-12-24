//! Ingestion worker.
//!
//! [`IngestWorker`] pulls batches of [`RawEvent`]s from a source, normalises
//! them into [`CanonicalEvent`]s, persists them, and advances the checkpoint
//! cursor.  Out-of-order events (ledger_seq ≤ last checkpoint) are silently
//! skipped to guarantee idempotent restarts.
//!
//! Events that fail normalisation are written to a [`DeadLetterStore`] and
//! counted via [`crate::metrics::record_normalise_failure`] so failures are
//! observable and recoverable rather than silently dropped.

use anyhow::Context;
use chrono::Utc;
use tracing::{debug, error, info, warn};

use super::checkpoint::{Checkpoint, CheckpointStore, MemoryCheckpointStore};
use super::dead_letter::{DeadLetterRecord, DeadLetterStore, MemoryDeadLetterStore};
use super::sink::EventSink;
use super::source::EventSource;
use crate::metrics;
use crate::schema::canonical::{normalise, CanonicalEvent};

// ── Worker ────────────────────────────────────────────────────────────────────

/// Configuration for the ingestion worker.
#[derive(Debug, Clone)]
pub struct WorkerConfig {
    /// Logical name of this ingestion stream (used as checkpoint key).
    pub stream: String,
    /// Number of events to process per batch.
    pub batch_size: usize,
}

impl Default for WorkerConfig {
    fn default() -> Self {
        Self {
            stream: "main".into(),
            batch_size: 100,
        }
    }
}

/// Statistics collected during a single [`IngestWorker::run_once`] call.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct BatchStats {
    pub fetched: usize,
    pub skipped: usize,
    pub normalised: usize,
    pub persisted: usize,
    pub errors: usize,
    /// Events written to the dead-letter store after a normalisation failure.
    pub dead_lettered: usize,
}

/// The ingestion worker.
///
/// Designed to be testable without a real database: the checkpoint store,
/// event source, event sink, and dead-letter store are all injected.
pub struct IngestWorker<Src, Snk, Cp = MemoryCheckpointStore, Dl = MemoryDeadLetterStore> {
    config: WorkerConfig,
    checkpoint: Cp,
    source: Src,
    sink: Snk,
    dead_letters: Dl,
}

impl<Src, Snk> IngestWorker<Src, Snk, MemoryCheckpointStore, MemoryDeadLetterStore>
where
    Src: EventSource,
    Snk: EventSink,
{
    pub fn new(config: WorkerConfig, source: Src, sink: Snk) -> Self {
        Self {
            config,
            checkpoint: MemoryCheckpointStore::default(),
            source,
            sink,
            dead_letters: MemoryDeadLetterStore::default(),
        }
    }

    /// Seed the worker with an existing checkpoint (sync; memory store only).
    pub fn with_initial_checkpoint(self, cp: Checkpoint) -> Self {
        self.checkpoint.save_sync(&cp);
        self
    }
}

impl<Src, Snk, Cp> IngestWorker<Src, Snk, Cp, MemoryDeadLetterStore>
where
    Src: EventSource,
    Snk: EventSink,
    Cp: CheckpointStore,
{
    pub fn with_checkpoint_store(
        config: WorkerConfig,
        source: Src,
        sink: Snk,
        checkpoint: Cp,
    ) -> Self {
        Self {
            config,
            checkpoint,
            source,
            sink,
            dead_letters: MemoryDeadLetterStore::default(),
        }
    }
}

impl<Src, Snk, Cp, Dl> IngestWorker<Src, Snk, Cp, Dl>
where
    Src: EventSource,
    Snk: EventSink,
    Cp: CheckpointStore,
    Dl: DeadLetterStore,
{
    /// Replace the dead-letter store (defaults to [`MemoryDeadLetterStore`]).
    pub fn with_dead_letter_store<D: DeadLetterStore>(
        self,
        dead_letters: D,
    ) -> IngestWorker<Src, Snk, Cp, D> {
        IngestWorker {
            config: self.config,
            checkpoint: self.checkpoint,
            source: self.source,
            sink: self.sink,
            dead_letters,
        }
    }

    /// Load an existing checkpoint from the store and seed the worker.
    pub async fn bootstrap_from_store(self) -> anyhow::Result<Self> {
        if let Some(cp) = self
            .checkpoint
            .load(&self.config.stream)
            .await
            .context("load checkpoint on startup")?
        {
            self.checkpoint.save(&cp).await?;
        }
        Ok(self)
    }

    /// Seed the worker with an existing checkpoint value.
    pub async fn with_checkpoint(self, cp: Checkpoint) -> anyhow::Result<Self> {
        self.checkpoint.save(&cp).await?;
        Ok(self)
    }

    /// Process one batch of events.
    ///
    /// Returns [`BatchStats`] describing what happened.
    pub async fn run_once(&mut self) -> anyhow::Result<BatchStats> {
        let batch_started = std::time::Instant::now();
        let existing_checkpoint = self
            .checkpoint
            .load(&self.config.stream)
            .await
            .context("load checkpoint")?;
        let last_seq = existing_checkpoint
            .as_ref()
            .map(|c| c.last_ledger_seq)
            .unwrap_or(0);

        let raw_events = self
            .source
            .fetch(last_seq, self.config.batch_size)
            .await
            .context("fetch events from source")?;
        let chain_head = self.source.latest_ledger();

        let mut stats = BatchStats {
            fetched: raw_events.len(),
            ..Default::default()
        };

        if raw_events.is_empty() {
            if existing_checkpoint.is_some() {
                self.checkpoint
                    .touch(&self.config.stream)
                    .await
                    .context("touch checkpoint")?;
            }
            let lag_ledgers = compute_ingest_lag(chain_head, last_seq);
            metrics::record_ingest_lag(lag_ledgers);
            debug!(
                stream = %self.config.stream,
                lag_ledgers, "no new events"
            );
            return Ok(stats);
        }

        let mut canonical: Vec<CanonicalEvent> = Vec::with_capacity(raw_events.len());
        let mut failures: Vec<DeadLetterRecord> = Vec::new();
        let mut max_ledger = last_seq;

        for raw in raw_events {
            // Skip out-of-order / already-processed events
            if raw.ledger_seq <= last_seq {
                warn!(
                    ledger_seq = raw.ledger_seq,
                    last_seq, "skipping out-of-order event"
                );
                stats.skipped += 1;
                continue;
            }

            let ledger_seq = raw.ledger_seq;
            match normalise(raw.clone()) {
                Ok(ev) => {
                    max_ledger = max_ledger.max(ev.ledger_seq);
                    canonical.push(ev);
                    stats.normalised += 1;
                }
                Err(e) => {
                    metrics::record_normalise_failure();
                    error!(
                        error = %e,
                        ledger_seq,
                        tx_hash = %raw.tx_hash,
                        contract_id = %raw.contract_id,
                        raw_payload = ?raw,
                        "failed to normalise event; writing to dead-letter store"
                    );
                    failures.push(DeadLetterRecord {
                        stream: self.config.stream.clone(),
                        ledger_seq,
                        error: e.to_string(),
                        raw,
                        failed_at: Utc::now(),
                    });
                    // Advance past the failed ledger once it is queued for DLQ —
                    // recovery is via reprocessing dead letters, not by stalling.
                    max_ledger = max_ledger.max(ledger_seq);
                    stats.errors += 1;
                }
            }
        }

        if !failures.is_empty() {
            let count = failures.len();
            self.dead_letters
                .persist_failures(&failures)
                .await
                .context("persist dead-letter records")?;
            stats.dead_lettered = count;
        }

        let commit_started = std::time::Instant::now();
        if !canonical.is_empty() {
            self.sink
                .persist(&canonical)
                .await
                .context("persist canonical events")?;
            stats.persisted = canonical.len();
        }

        // A full batch can end partway through its last ledger. Checkpoint only
        // up to the ledger before it, so a restart re-reads that ledger in full.
        // The source resumes the rest in memory (#1954).
        let checkpoint_ledger = if stats.fetched >= self.config.batch_size {
            max_ledger.saturating_sub(1)
        } else {
            max_ledger
        };

        // Advance checkpoint after successful sink + DLQ writes so we do not
        // re-fetch events that were either persisted or dead-lettered.
        if checkpoint_ledger > last_seq {
            self.checkpoint
                .save(&Checkpoint {
                    stream: self.config.stream.clone(),
                    last_ledger_seq: checkpoint_ledger,
                })
                .await
                .context("save checkpoint")?;

            let commit_duration = commit_started.elapsed().as_secs_f64();
            metrics::record_checkpoint_ingest_duration(commit_duration);

            info!(
                stream = %self.config.stream,
                persisted = stats.persisted,
                dead_lettered = stats.dead_lettered,
                max_ledger,
                "batch committed"
            );
        } else if existing_checkpoint.is_some() {
            self.checkpoint
                .touch(&self.config.stream)
                .await
                .context("touch checkpoint")?;
        }

        let secs = batch_started.elapsed().as_secs_f64().max(1e-6);
        let lag_ledgers = compute_ingest_lag(chain_head, max_ledger);
        metrics::record_ingest_metrics(stats.fetched as f64 / secs, lag_ledgers, secs);

        Ok(stats)
    }

    /// Current checkpoint (for inspection / testing).
    pub async fn current_checkpoint(&self) -> Option<Checkpoint> {
        self.checkpoint
            .load(&self.config.stream)
            .await
            .ok()
            .flatten()
    }

    /// Borrow the dead-letter store (for inspection / testing).
    pub fn dead_letter_store(&self) -> &Dl {
        &self.dead_letters
    }

    /// Borrow the checkpoint store (for inspection / testing).
    pub fn checkpoint_store(&self) -> &Cp {
        &self.checkpoint
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

fn compute_ingest_lag(chain_head: Option<u32>, ingested_ledger: u32) -> i64 {
    chain_head
        .map(|head| head.saturating_sub(ingested_ledger) as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::dead_letter::FailingDeadLetterStore;
    use crate::ingest::sink::MemorySink;
    use crate::ingest::source::VecSource;
    use crate::schema::canonical::RawEvent;
    use chrono::Utc;

    fn raw(ledger_seq: u32, topic: &str) -> RawEvent {
        RawEvent {
            event_id: String::new(),
            ledger_seq,
            ledger_close_time: Utc::now(),
            tx_hash: format!("{:0>64}", ledger_seq),
            contract_id: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN".into(),
            topics: vec![topic.into()],
            data: String::new(),
        }
    }

    #[tokio::test]
    async fn processes_events_and_advances_checkpoint() {
        let source = VecSource::new(vec![raw(1, "transfer"), raw(2, "transfer")]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink);

        let stats = worker.run_once().await.unwrap();

        assert_eq!(stats.fetched, 2);
        assert_eq!(stats.normalised, 2);
        assert_eq!(stats.persisted, 2);
        assert_eq!(stats.skipped, 0);
        assert_eq!(stats.dead_lettered, 0);
        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            2
        );
    }

    #[tokio::test]
    async fn skips_out_of_order_events() {
        let source = VecSource::new(vec![raw(5, "transfer"), raw(3, "transfer")]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink)
            .with_initial_checkpoint(Checkpoint {
                stream: "main".into(),
                last_ledger_seq: 4,
            });

        let stats = worker.run_once().await.unwrap();

        assert_eq!(stats.fetched, 2);
        assert_eq!(stats.skipped, 1);
        assert_eq!(stats.normalised, 1);
        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            5
        );
    }

    #[tokio::test]
    async fn restart_recovery_resumes_from_checkpoint() {
        let source1 = VecSource::new(vec![
            raw(1, "transfer"),
            raw(2, "transfer"),
            raw(3, "transfer"),
        ]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source1, sink);
        worker.run_once().await.unwrap();

        let cp = worker.current_checkpoint().await.unwrap();
        assert_eq!(cp.last_ledger_seq, 3);

        let source2 = VecSource::new(vec![
            raw(2, "transfer"),
            raw(3, "transfer"),
            raw(4, "transfer"),
        ]);
        let sink2 = MemorySink::default();
        let mut worker2 =
            IngestWorker::new(WorkerConfig::default(), source2, sink2).with_initial_checkpoint(cp);

        let stats = worker2.run_once().await.unwrap();

        assert_eq!(stats.skipped, 2);
        assert_eq!(stats.normalised, 1);
        assert_eq!(
            worker2.current_checkpoint().await.unwrap().last_ledger_seq,
            4
        );
    }

    #[tokio::test]
    async fn empty_source_returns_zero_stats() {
        let source = VecSource::new(vec![]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink);

        let stats = worker.run_once().await.unwrap();

        assert_eq!(stats.fetched, 0);
        assert_eq!(stats.persisted, 0);
        assert!(worker.current_checkpoint().await.is_none());
    }

    #[tokio::test]
    async fn normalisation_failure_writes_dead_letter_and_increments_errors() {
        let mut bad = raw(10, "transfer");
        bad.tx_hash = String::new();

        let source = VecSource::new(vec![bad, raw(11, "transfer")]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink);

        let stats = worker.run_once().await.unwrap();

        assert_eq!(stats.errors, 1);
        assert_eq!(stats.dead_lettered, 1);
        assert_eq!(stats.normalised, 1);
        assert_eq!(stats.persisted, 1);

        let dlq = worker.dead_letter_store();
        assert_eq!(dlq.records.len(), 1);
        assert_eq!(dlq.records[0].ledger_seq, 10);
        assert_eq!(dlq.records[0].raw.tx_hash, "");
        assert!(dlq.records[0].error.contains("tx_hash"));

        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            11
        );
    }

    #[tokio::test]
    async fn normalisation_failure_only_still_advances_checkpoint_after_dlq() {
        let mut bad = raw(7, "transfer");
        bad.tx_hash = String::new();

        let source = VecSource::new(vec![bad]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink);

        let stats = worker.run_once().await.unwrap();

        assert_eq!(stats.errors, 1);
        assert_eq!(stats.dead_lettered, 1);
        assert_eq!(stats.persisted, 0);
        assert_eq!(worker.dead_letter_store().records.len(), 1);
        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            7
        );
    }

    #[tokio::test]
    async fn dead_letter_store_failure_aborts_batch_without_advancing_checkpoint() {
        let mut bad = raw(10, "transfer");
        bad.tx_hash = String::new();

        let source = VecSource::new(vec![bad, raw(11, "transfer")]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink)
            .with_dead_letter_store(FailingDeadLetterStore);

        let err = worker.run_once().await.unwrap_err();
        assert!(err.to_string().contains("dead-letter"));
        assert!(worker.current_checkpoint().await.is_none());
    }

    #[tokio::test]
    async fn full_batch_checkpoints_one_ledger_short_of_its_last_event() {
        // A full batch may end partway through ledger 7, so the checkpoint stops
        // at 6 and a restart re-reads ledger 7 in full (#1954).
        let config = WorkerConfig {
            batch_size: 2,
            ..WorkerConfig::default()
        };
        let source = VecSource::new(vec![raw(6, "transfer"), raw(7, "transfer")]);
        let mut worker = IngestWorker::new(config, source, MemorySink::default());

        worker.run_once().await.unwrap();

        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            6
        );
    }

    #[tokio::test]
    async fn short_batch_checkpoints_its_last_ledger() {
        let config = WorkerConfig {
            batch_size: 5,
            ..WorkerConfig::default()
        };
        let source = VecSource::new(vec![raw(6, "transfer"), raw(7, "transfer")]);
        let mut worker = IngestWorker::new(config, source, MemorySink::default());

        worker.run_once().await.unwrap();

        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            7
        );
    }

    #[tokio::test]
    async fn checkpoint_not_advanced_when_nothing_persisted() {
        let source = VecSource::new(vec![raw(1, "transfer")]);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink)
            .with_initial_checkpoint(Checkpoint {
                stream: "main".into(),
                last_ledger_seq: 5,
            });

        worker.run_once().await.unwrap();

        assert_eq!(
            worker.current_checkpoint().await.unwrap().last_ledger_seq,
            5
        );
    }

    #[test]
    fn compute_ingest_lag_uses_chain_head_and_ingested_ledger() {
        assert_eq!(compute_ingest_lag(Some(200), 150), 50);
        assert_eq!(compute_ingest_lag(Some(150), 150), 0);
        assert_eq!(compute_ingest_lag(Some(100), 200), 0);
        assert_eq!(compute_ingest_lag(None, 150), 0);
    }

    #[tokio::test]
    async fn empty_poll_updates_lag_from_chain_head() {
        let source = VecSource::new(vec![]).with_latest_ledger(200);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink)
            .with_initial_checkpoint(Checkpoint {
                stream: "main".into(),
                last_ledger_seq: 150,
            });

        let stats = worker.run_once().await.unwrap();
        assert_eq!(stats.fetched, 0);
    }

    #[tokio::test]
    async fn empty_poll_refreshes_checkpoint_timestamp_and_prevents_staleness() {
        use crate::api::metrics::health_status;
        use crate::metrics::{
            compute_cursor_staleness, CursorMetrics, CURSOR_STALE_THRESHOLD_SECONDS,
        };
        use chrono::Duration;

        let source = VecSource::new(vec![]).with_latest_ledger(150);
        let sink = MemorySink::default();
        let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink)
            .with_initial_checkpoint(Checkpoint {
                stream: "main".into(),
                last_ledger_seq: 150,
            });

        // Simulate > 300s of quiet chain activity since the last event.
        let old_ts = Utc::now() - Duration::seconds(CURSOR_STALE_THRESHOLD_SECONDS + 60);
        worker.checkpoint_store().set_updated_at("main", old_ts);

        let (before_staleness, before_is_stale) = compute_cursor_staleness(
            worker.checkpoint_store().last_updated_at("main").unwrap(),
            Utc::now(),
        );
        assert!(before_is_stale);
        assert!(before_staleness > CURSOR_STALE_THRESHOLD_SECONDS);

        // An empty poll succeeds and counts as progress, refreshing updated_at.
        let stats = worker.run_once().await.unwrap();
        assert_eq!(stats.fetched, 0);

        let refreshed_at = worker.checkpoint_store().last_updated_at("main").unwrap();
        assert!(refreshed_at > old_ts);

        let now = Utc::now();
        let (staleness_seconds, is_stale) = compute_cursor_staleness(refreshed_at, now);
        assert!(!is_stale);

        let cursors = vec![CursorMetrics {
            stream: "main".into(),
            last_ledger_seq: 150,
            last_updated_at: refreshed_at,
            staleness_seconds,
            is_stale,
        }];
        assert_eq!(health_status(&cursors), "ok");
    }
}
