use ancore_indexer::ingest::{Checkpoint, IngestWorker, MemorySink, VecSource, WorkerConfig};
use ancore_indexer::schema::canonical::RawEvent;
use chrono::Utc;
use metrics_exporter_prometheus::PrometheusBuilder;

fn sample_event(ledger_seq: u32) -> RawEvent {
    RawEvent {
        event_id: String::new(),
        ledger_seq,
        ledger_close_time: Utc::now(),
        tx_hash: format!("{:0>64}", ledger_seq),
        contract_id: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN".into(),
        topics: vec!["transfer".into()],
        data: String::new(),
    }
}

fn gauge_value(rendered: &str, name: &str) -> f64 {
    rendered
        .lines()
        .find(|line| line.starts_with(&format!("{name} ")))
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse().ok())
        .unwrap_or_else(|| panic!("metric {name} missing from scrape output:\n{rendered}"))
}

#[tokio::test]
async fn ingest_lag_gauge_is_chain_head_minus_ingested_ledger() {
    let handle = PrometheusBuilder::new()
        .install_recorder()
        .expect("install prometheus recorder");

    // Two events ingested up to ledger 11, chain head 15: lag is 4, not the fetch count of 2.
    let source = VecSource::new(vec![sample_event(10), sample_event(11)]).with_latest_ledger(15);
    let sink = MemorySink::default();
    let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink);

    let stats = worker.run_once().await.unwrap();
    assert_eq!(stats.persisted, 2);

    let rendered = handle.render();
    assert_eq!(gauge_value(&rendered, "indexer_ingest_lag_ledgers"), 4.0);

    // Empty poll with checkpoint at 11 and chain head 20: the gauge still moves to 9.
    let source = VecSource::new(vec![]).with_latest_ledger(20);
    let sink = MemorySink::default();
    let mut worker = IngestWorker::new(WorkerConfig::default(), source, sink)
        .with_initial_checkpoint(Checkpoint {
            stream: "main".into(),
            last_ledger_seq: 11,
        });

    let stats = worker.run_once().await.unwrap();
    assert_eq!(stats.fetched, 0);

    let rendered = handle.render();
    assert_eq!(gauge_value(&rendered, "indexer_ingest_lag_ledgers"), 9.0);
}
