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
