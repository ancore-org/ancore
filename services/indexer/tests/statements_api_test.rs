//! Integration tests for the statements API rows endpoint.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::Value;
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use tower::ServiceExt;

use indexer::api::statements::router;
use indexer::ingest::postgres_sink::PostgresSink;

/// Build a test database pool. Tests are skipped when `DATABASE_URL` is not set.
async fn test_pool() -> Option<PgPool> {
    let url = std::env::var("DATABASE_URL").ok()?;
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("failed to connect to test database");
    Some(pool)
}

async fn setup(pool: &PgPool) {
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS ingested_activity (
            id BIGSERIAL PRIMARY KEY,
            tx_hash TEXT NOT NULL,
            account TEXT NOT NULL,
            amount TEXT,
            asset TEXT,
            asset_code TEXT,
            asset_issuer TEXT,
            status TEXT,
            memo TEXT,
            metadata JSONB,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        "#,
    )
    .execute(pool)
    .await
    .expect("failed to create ingested_activity table");

    sqlx::query("TRUNCATE ingested_activity RESTART IDENTITY")
        .execute(pool)
        .await
        .expect("failed to truncate ingested_activity");
}

async fn fetch_rows(pool: PgPool) -> Vec<Value> {
    let app = router(pool);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/statements/rows")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .expect("request failed");

    assert_eq!(response.status(), StatusCode::OK);

    let body = response.into_body().collect().await.unwrap().to_bytes();
    let json: Value = serde_json::from_slice(&body).expect("invalid json response");

    match json {
        Value::Array(rows) => rows,
        Value::Object(mut obj) => obj
            .remove("rows")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

#[tokio::test]
async fn confirmed_payment_row_reports_confirmed_status() {
    let Some(pool) = test_pool().await else {
        return;
    };
    setup(&pool).await;

    let sink = PostgresSink::new(pool.clone());
    sink.record_payment(
        "tx-confirmed-1",
        "GACCOUNT1",
        Some("100.0000000"),
        "native",
        Some("confirmed"),
        None,
    )
    .await
    .expect("failed to record payment");

    let rows = fetch_rows(pool).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["status"], Value::String("confirmed".to_string()));
}

#[tokio::test]
async fn row_with_memo_shows_memo_not_tx_hash() {
    let Some(pool) = test_pool().await else {
        return;
    };
    setup(&pool).await;

    let sink = PostgresSink::new(pool.clone());
    sink.record_payment(
        "tx-memo-1",
        "GACCOUNT2",
        Some("25.0000000"),
        "native",
        Some("confirmed"),
        Some("rent payment"),
    )
    .await
    .expect("failed to record payment");

    let rows = fetch_rows(pool).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["memo"], Value::String("rent payment".to_string()));
    assert_ne!(rows[0]["memo"], Value::String("tx-memo-1".to_string()));
}

#[tokio::test]
async fn ingested_rows_never_report_unknown_status() {
    let Some(pool) = test_pool().await else {
        return;
    };
    setup(&pool).await;

    let sink = PostgresSink::new(pool.clone());
    sink.record_payment(
        "tx-unknown-1",
        "GACCOUNT3",
        Some("10.0000000"),
        "native",
        Some("confirmed"),
        None,
    )
    .await
    .expect("failed to record payment");

    let rows = fetch_rows(pool).await;
    assert_eq!(rows.len(), 1);
    assert_ne!(rows[0]["status"], Value::String("unknown".to_string()));
}

#[tokio::test]
async fn native_payment_shows_xlm_asset() {
    let Some(pool) = test_pool().await else {
        return;
    };
    setup(&pool).await;

    let sink = PostgresSink::new(pool.clone());
    sink.record_payment(
        "tx-native-1",
        "GACCOUNT4",
        Some("50.0000000"),
        "native",
        Some("confirmed"),
        None,
    )
    .await
    .expect("failed to record payment");

    let rows = fetch_rows(pool).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["asset"], Value::String("XLM".to_string()));
}

#[tokio::test]
async fn usdc_payment_shows_code_and_separate_issuer() {
    let Some(pool) = test_pool().await else {
        return;
    };
    setup(&pool).await;

    let issuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    let sink = PostgresSink::new(pool.clone());
    sink.record_payment(
        "tx-usdc-1",
        "GACCOUNT5",
        Some("75.0000000"),
        &format!("USDC:{issuer}"),
        Some("confirmed"),
        None,
    )
    .await
    .expect("failed to record payment");

    let rows = fetch_rows(pool).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["asset_code"], Value::String("USDC".to_string()));
    assert_eq!(rows[0]["asset_issuer"], Value::String(issuer.to_string()));
}

#[tokio::test]
async fn null_amount_serialises_as_null_not_zero() {
    let Some(pool) = test_pool().await else {
        return;
    };
    setup(&pool).await;

    let sink = PostgresSink::new(pool.clone());
    sink.record_payment(
        "tx-null-amount-1",
        "GACCOUNT6",
        None,
        "native",
        Some("confirmed"),
        None,
    )
    .await
    .expect("failed to record payment");

    let rows = fetch_rows(pool).await;
    assert_eq!(rows.len(), 1);
    assert!(rows[0]["amount"].is_null());
    assert_ne!(rows[0]["amount"], Value::String("0".to_string()));
}