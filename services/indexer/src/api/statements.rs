use axum::{
    extract::{Path, Query, State},
    response::Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::api::validation::validate_account_id;
use crate::error::{ApiError, Result};
use crate::repositories::account_activity::{ActivityFilter, CursorPage};

#[derive(Debug, Deserialize)]
pub struct StatementRowsQuery {
    cursor_after: Option<String>,
    limit: Option<u32>,
    from_date: String,
    to_date: String,
}

#[derive(Debug, Serialize)]
pub struct StatementRow {
    id: String,
    timestamp: DateTime<Utc>,
    counterparty: String,
    amount: String,
    asset: String,
    status: Option<String>,
    memo_or_reference: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct StatementRowsResponse {
    rows: Vec<StatementRow>,
    next_cursor: Option<String>,
}

fn parse_iso_datetime(s: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| {
            ApiError::InvalidFilter(format!(
                "Invalid datetime format: {}, expected ISO 8601 (RFC3339)",
                s
            ))
        })
}

fn metadata_string(metadata: Option<&serde_json::Value>, key: &str) -> Option<String> {
    metadata
        .and_then(|value| value.get(key))
        .and_then(|value| value.as_str())
        .map(ToString::to_string)
}

fn statement_row(activity: crate::repositories::account_activity::ActivityRecord) -> StatementRow {
    let status = metadata_string(activity.metadata.as_ref(), "status");
    let memo_or_reference = metadata_string(activity.metadata.as_ref(), "memoOrReference")
        .or_else(|| metadata_string(activity.metadata.as_ref(), "memo"))
        .or_else(|| metadata_string(activity.metadata.as_ref(), "reference"));

    StatementRow {
        id: activity.id.to_string(),
        timestamp: activity.created_at,
        counterparty: activity.counterparty.unwrap_or_else(|| "—".to_string()),
        amount: activity.amount.unwrap_or_else(|| "0".to_string()),
        asset: activity.asset.unwrap_or_else(|| "XLM".to_string()),
        status,
        memo_or_reference,
    }
}

pub async fn rows_handler(
    State(db): State<PgPool>,
    Path(account_id): Path<String>,
    Query(params): Query<StatementRowsQuery>,
) -> Result<Json<StatementRowsResponse>> {
    validate_account_id(&account_id)?;

    let from_date = parse_iso_datetime(&params.from_date)?;
    let to_date = parse_iso_datetime(&params.to_date)?;
    if from_date > to_date {
        return Err(ApiError::InvalidFilter(
            "from_date must be <= to_date".to_string(),
        ));
    }

    let filter = ActivityFilter {
        from_date: Some(from_date),
        to_date: Some(to_date),
        ..Default::default()
    };
    let page = CursorPage {
        after: params.cursor_after,
        before: None,
        limit: params.limit,
    };

    let result = crate::repositories::account_activity::get_account_activity(
        &db,
        &account_id,
        &filter,
        &page,
    )
    .await?;

    let rows = result.items.into_iter().map(statement_row).collect();

    Ok(Json(StatementRowsResponse {
        rows,
        next_cursor: result.next_cursor,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repositories::account_activity::ActivityRecord;
    use chrono::TimeZone;
    use uuid::Uuid;

    fn sample_activity(metadata: Option<serde_json::Value>) -> ActivityRecord {
        ActivityRecord {
            id: Uuid::nil(),
            account_id: "GACCOUNT".to_string(),
            activity_type: "payment".to_string(),
            amount: Some("10.0000000".to_string()),
            asset: Some("native".to_string()),
            asset_code: Some("XLM".to_string()),
            asset_issuer: None,
            counterparty: Some("GCOUNTERPARTY".to_string()),
            tx_hash: "a".repeat(64),
            ledger_seq: 42,
            created_at: Utc.with_ymd_and_hms(2026, 1, 2, 3, 4, 5).unwrap(),
            metadata,
        }
    }

    #[test]
    fn statement_row_uses_ingested_status_and_memo() {
        let row = statement_row(sample_activity(Some(
            serde_json::json!({ "status": "confirmed", "memo": "invoice-42" }),
        )));

        assert_eq!(row.status.as_deref(), Some("confirmed"));
        assert_eq!(row.memo_or_reference.as_deref(), Some("invoice-42"));
    }

    #[test]
    fn statement_row_prefers_memo_or_reference_key() {
        let row = statement_row(sample_activity(Some(serde_json::json!({
            "status": "confirmed",
            "memo": "fallback",
            "memoOrReference": "primary"
        }))));

        assert_eq!(row.memo_or_reference.as_deref(), Some("primary"));
    }

    #[test]
    fn statement_row_does_not_invent_status_or_memo() {
        let row = statement_row(sample_activity(None));

        assert_eq!(row.status, None);
        assert_eq!(row.memo_or_reference, None);
    }
}
