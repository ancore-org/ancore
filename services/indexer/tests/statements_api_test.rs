use axum::{
<<<<<<< HEAD
    body::{Body, Bytes},
    http::{Request, StatusCode},
    Router,
};
use chrono::{Duration, TimeZone, Utc};
use http_body_util::BodyExt;
=======
    body::Body,
    http::{Request, StatusCode},
    Router,
};
use chrono::{TimeZone, Utc};
use http_body_util::BodyExt;
use serde_json::{json, Value};
>>>>>>> origin/main
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

<<<<<<< HEAD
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
=======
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
>>>>>>> origin/main
}
