use axum::{
    body::{Body, Bytes},
    http::{Request, StatusCode},
    Router,
};
use chrono::{Duration, TimeZone, Utc};
use http_body_util::BodyExt;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use ancore_indexer::api::statements;

async fn response_body_bytes(response: axum::response::Response) -> Bytes {
    response.into_body().collect().await.unwrap().to_bytes()
}

async fn setup_test_app() -> (Router, PgPool) {
    dotenvy::dotenv().ok();

    let database_url = std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| {
        "postgresql://postgres:postgres@localhost:5432/ancore_test".to_string()
    });

    let pool = PgPool::connect(&database_url)
        .await
        .expect("Failed to connect to test database");

    sqlx::query("TRUNCATE TABLE account_activity CASCADE")
        .execute(&pool)
        .await
        .expect("Failed to truncate table");

    let app = Router::new()
        .route(
            "/api/v1/accounts/:account_id/statements/rows",
            axum::routing::get(statements::rows_handler),
        )
        .with_state(pool.clone());

    (app, pool)
}

async fn insert_activity(
    pool: &PgPool,
    account_id: &str,
    created_at: chrono::DateTime<Utc>,
    metadata: Option<serde_json::Value>,
) {
    sqlx::query(
        "INSERT INTO account_activity (id, account_id, activity_type, amount, asset, counterparty, tx_hash, ledger_seq, created_at, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(Uuid::new_v4())
    .bind(account_id)
    .bind("payment")
    .bind("10.0000000")
    .bind("native")
    .bind("GCOUNTERPARTY")
    .bind("a".repeat(64))
    .bind(42_i64)
    .bind(created_at)
    .bind(metadata)
    .execute(pool)
    .await
    .expect("Failed to insert test activity");
}

#[tokio::test]
#[ignore]
async fn statement_rows_report_ingested_status_and_memo() {
    let (app, pool) = setup_test_app().await;

    let account_id = "GBBM6BKZPEHWYO3E3YKREDPQXMS4VK35YLNU7NFBRI26RAN7GI5POFBB";
    let timestamp = Utc.with_ymd_and_hms(2026, 1, 2, 3, 4, 5).unwrap();
    insert_activity(
        &pool,
        account_id,
        timestamp,
        Some(serde_json::json!({ "status": "confirmed", "memo": "invoice-42" })),
    )
    .await;
    insert_activity(&pool, account_id, timestamp + Duration::seconds(1), None).await;

    let from = "2026-01-01T00:00:00Z";
    let to = "2026-01-03T00:00:00Z";
    let response = app
        .oneshot(
            Request::builder()
                .uri(&format!(
                    "/api/v1/accounts/{}/statements/rows?from_date={}&to_date={}",
                    account_id, from, to
                ))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);

    let body = response_body_bytes(response).await;
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let rows = json["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);

    let ingested = rows
        .iter()
        .find(|row| row["timestamp"] == "2026-01-02T03:04:05Z")
        .expect("seeded ingested row missing");
    assert_eq!(ingested["status"], "confirmed");
    assert_eq!(ingested["memo_or_reference"], "invoice-42");

    let unannotated = rows
        .iter()
        .find(|row| row["timestamp"] == "2026-01-02T03:04:06Z")
        .expect("seeded unannotated row missing");
    assert!(unannotated["status"].is_null());
    assert!(unannotated["memo_or_reference"].is_null());
    assert!(!std::str::from_utf8(&body).unwrap().contains("unknown"));
}
