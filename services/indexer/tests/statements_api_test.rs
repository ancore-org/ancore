<<<<<<< HEAD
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
=======
use axum::{
    body::Body,
    http::{Request, StatusCode},
    Router,
};
use chrono::{TimeZone, Utc};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use ancore_indexer::{api::statements, repositories::account_activity::invalidate_account_response_cache};

const ACCOUNT: &str = "GBBM6BKZPEHWYO3E3YKREDPQXMS4VK35YLNU7NFBRI26RAN7GI5POFBB";
const RANGE: &str = "from_date=2024-01-15T00:00:00Z&to_date=2024-01-16T00:00:00Z";

async fn request(app: &Router, account: &str, query: &str) -> (StatusCode, Value) {
    let uri = format!("/api/v1/accounts/{account}/statements/rows?{query}");
    let response = app
        .clone()
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap())
}

async fn insert(pool: &PgPool, seconds: i64, metadata: Option<Value>) -> Uuid {
    let id = Uuid::new_v4();
    let time = Utc.with_ymd_and_hms(2024, 1, 15, 12, 0, 0).unwrap()
        + chrono::Duration::seconds(seconds);
    sqlx::query(
        "INSERT INTO account_activity (id, account_id, activity_type, amount, asset, counterparty, tx_hash, ledger_seq, created_at, metadata)
         VALUES ($1, $2, 'payment', NULL, NULL, NULL, $3, $4, $5, $6)",
    )
    .bind(id)
    .bind(ACCOUNT)
    .bind(id.to_string())
    .bind(seconds)
    .bind(time)
    .bind(metadata)
    .execute(pool)
    .await
    .unwrap();
    id
}

// Requires a migrated, dedicated TEST_DATABASE_URL, like account_activity_api_test.
#[tokio::test]
#[ignore]
async fn statement_rows_integration() {
    dotenvy::dotenv().ok();
    let url = std::env::var("TEST_DATABASE_URL")
        .unwrap_or_else(|_| "postgresql://postgres:postgres@localhost:5432/ancore_test".into());
    let pool = PgPool::connect(&url).await.expect("connect to test database");
    sqlx::query("DELETE FROM account_activity WHERE account_id = $1")
        .bind(ACCOUNT)
        .execute(&pool)
        .await
        .unwrap();
    invalidate_account_response_cache();
    let app = Router::new()
        .route("/api/v1/accounts/{account_id}/statements/rows", axum::routing::get(statements::rows_handler))
        .with_state(pool.clone());

    let (status, body) = request(&app, "invalid", RANGE).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "INVALID_FILTER");
    for query in [
        "from_date=bad&to_date=2024-01-16T00:00:00Z",
        "from_date=2024-01-15T00:00:00Z&to_date=bad",
        "from_date=2024-01-17T00:00:00Z&to_date=2024-01-16T00:00:00Z",
    ] {
        let (status, body) = request(&app, ACCOUNT, query).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["code"], "INVALID_FILTER");
    }
    let (status, body) = request(&app, ACCOUNT, RANGE).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["rows"], json!([]));
    assert!(body["next_cursor"].is_null());

    let default_id = insert(&pool, 0, None).await;
    let reference_id = insert(&pool, 1, Some(json!({"reference": "ref"}))).await;
    let memo_id = insert(&pool, 2, Some(json!({"memo": "memo", "reference": "ref"}))).await;
    let priority_id = insert(&pool, 3, Some(json!({"status": "confirmed", "memoOrReference": "primary", "memo": "memo", "reference": "ref"}))).await;
    insert(&pool, -86400, None).await;
    insert(&pool, 86400, None).await;
    invalidate_account_response_cache();

    let (status, body) = request(&app, ACCOUNT, RANGE).await;
    assert_eq!(status, StatusCode::OK);
    let rows = body["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0]["id"], priority_id.to_string());
    assert_eq!(rows[0]["status"], "confirmed");
    assert_eq!(rows[0]["memo_or_reference"], "primary");
    assert_eq!(rows[1]["id"], memo_id.to_string());
    assert_eq!(rows[1]["memo_or_reference"], "memo");
    assert_eq!(rows[2]["id"], reference_id.to_string());
    assert_eq!(rows[2]["memo_or_reference"], "ref");
    assert_eq!(rows[3]["id"], default_id.to_string());
    assert_eq!(rows[3]["status"], "unknown");
    assert_eq!(rows[3]["asset"], "XLM");
    assert_eq!(rows[3]["counterparty"], "—");
    assert_eq!(rows[3]["amount"], "0");
    assert_eq!(rows[3]["memo_or_reference"], default_id.to_string());

    let (status, first) = request(&app, ACCOUNT, &format!("{RANGE}&limit=2")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(first["rows"].as_array().unwrap().len(), 2);
    let cursor = first["next_cursor"].as_str().unwrap();
    let (status, second) = request(&app, ACCOUNT, &format!("{RANGE}&limit=2&cursor_after={cursor}")).await;
    assert_eq!(status, StatusCode::OK);
    let second_rows = second["rows"].as_array().unwrap();
    assert_eq!(second_rows.len(), 2);
    assert_eq!(second_rows[0]["id"], reference_id.to_string());
    assert_eq!(second_rows[1]["id"], default_id.to_string());
    assert!(second["next_cursor"].is_null());

    let (status, body) = request(&app, ACCOUNT, &format!("{RANGE}&cursor_after=invalid")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "INVALID_CURSOR");

    sqlx::query("DELETE FROM account_activity WHERE account_id = $1")
        .bind(ACCOUNT)
        .execute(&pool)
        .await
        .unwrap();
    invalidate_account_response_cache();
}
>>>>>>> origin/main
