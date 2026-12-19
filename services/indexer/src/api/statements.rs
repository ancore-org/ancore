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
    amount: Option<String>,
    asset: Option<String>,
    asset_issuer: Option<String>,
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

/// Normalise a raw asset string into `(code, issuer)`.
///
/// - `native` (case-insensitive) maps to `("XLM", None)`.
/// - `CODE:ISSUER` splits into `(Some(code), Some(issuer))`.
/// - A bare code is returned as `(Some(code), None)`.
fn normalise_asset(raw: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    if trimmed.eq_ignore_ascii_case("native") {
        return (Some("XLM".to_string()), None);
    }
    match trimmed.split_once(':') {
        Some((code, issuer)) => {
            let code = code.trim();
            let issuer = issuer.trim();
            (
                if code.is_empty() {
                    None
                } else {
                    Some(code.to_string())
                },
                if issuer.is_empty() {
                    None
                } else {
                    Some(issuer.to_string())
                },
            )
        }
        None => (Some(trimmed.to_string()), None),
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

    let rows = result
        .items
        .into_iter()
        .map(|activity| {
            let status = metadata_string(activity.metadata.as_ref(), "status");
            let memo_or_reference = metadata_string(activity.metadata.as_ref(), "memoOrReference")
                .or_else(|| metadata_string(activity.metadata.as_ref(), "memo"))
                .or_else(|| metadata_string(activity.metadata.as_ref(), "reference"));

            let (asset, asset_issuer) = activity
                .asset
                .as_deref()
                .map(normalise_asset)
                .unwrap_or((None, None));

            StatementRow {
                id: activity.id.to_string(),
                timestamp: activity.created_at,
                counterparty: activity.counterparty.unwrap_or_else(|| "—".to_string()),
                amount: activity.amount,
                asset,
                asset_issuer,
                status,
                memo_or_reference,
            }
        })
        .collect();

    Ok(Json(StatementRowsResponse {
        rows,
        next_cursor: result.next_cursor,
    }))
}
