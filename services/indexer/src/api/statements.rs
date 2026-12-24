use axum::{
    extract::{Path, Query, State},
    response::Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::api::validation::validate_account_id;
use crate::error::{ApiError, Result};
use crate::repositories::account_activity::{
    normalize_asset, ActivityFilter, ActivityRecord, CursorPage,
};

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
<<<<<<< HEAD
    amount: Option<String>,
    asset: Option<String>,
    asset_issuer: Option<String>,
    status: Option<String>,
    memo_or_reference: Option<String>,
=======
    /// Null when the source activity did not record an amount.
    amount: Option<String>,
    /// `XLM` for native payments, otherwise the asset code.
    asset_code: String,
    /// Issuer account for credit assets; null for native XLM.
    asset_issuer: Option<String>,
    status: String,
    memo_or_reference: String,
>>>>>>> origin/main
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

<<<<<<< HEAD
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
=======
fn statement_asset(
    raw_asset: Option<&str>,
    asset_code: Option<&str>,
    asset_issuer: Option<&str>,
) -> (String, Option<String>) {
    if let Some(code) = asset_code {
        return (code.to_string(), asset_issuer.map(ToString::to_string));
    }

    // Legacy rows may predate the normalized columns; derive them from the raw
    // asset string so `native` still reads as XLM and `CODE:ISSUER` splits.
    let (code, issuer) = normalize_asset(raw_asset);
    (code.unwrap_or_else(|| "unknown".to_string()), issuer)
}

fn to_statement_row(activity: ActivityRecord) -> StatementRow {
    let status = metadata_string(activity.metadata.as_ref(), "status")
        .unwrap_or_else(|| "unknown".to_string());
    let memo_or_reference = metadata_string(activity.metadata.as_ref(), "memoOrReference")
        .or_else(|| metadata_string(activity.metadata.as_ref(), "memo"))
        .or_else(|| metadata_string(activity.metadata.as_ref(), "reference"))
        .unwrap_or_else(|| activity.tx_hash.clone());
    let (asset_code, asset_issuer) = statement_asset(
        activity.asset.as_deref(),
        activity.asset_code.as_deref(),
        activity.asset_issuer.as_deref(),
    );

    StatementRow {
        id: activity.id.to_string(),
        timestamp: activity.created_at,
        counterparty: activity.counterparty.unwrap_or_else(|| "—".to_string()),
        amount: activity.amount,
        asset_code,
        asset_issuer,
        status,
        memo_or_reference,
>>>>>>> origin/main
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

<<<<<<< HEAD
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
=======
    let rows = result.items.into_iter().map(to_statement_row).collect();
>>>>>>> origin/main

    Ok(Json(StatementRowsResponse {
        rows,
        next_cursor: result.next_cursor,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use uuid::Uuid;

    fn activity(
        amount: Option<&str>,
        asset: Option<&str>,
        asset_code: Option<&str>,
        asset_issuer: Option<&str>,
    ) -> ActivityRecord {
        ActivityRecord {
            id: Uuid::new_v4(),
            account_id: "GBBM6BKZPEHWYO3E3YKREDPQXMS4VK35YLNU7NFBRI26RAN7GI5POFBB".to_string(),
            activity_type: "payment".to_string(),
            amount: amount.map(ToString::to_string),
            asset: asset.map(ToString::to_string),
            asset_code: asset_code.map(ToString::to_string),
            asset_issuer: asset_issuer.map(ToString::to_string),
            counterparty: None,
            tx_hash: "abc123".to_string(),
            ledger_seq: 1,
            created_at: Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap(),
            metadata: None,
        }
    }

    #[test]
    fn native_activity_reads_as_xlm() {
        let row = to_statement_row(activity(Some("10.0"), Some("native"), Some("XLM"), None));

        assert_eq!(row.asset_code, "XLM");
        assert_eq!(row.asset_issuer, None);
        assert_eq!(row.amount.as_deref(), Some("10.0"));
    }

    #[test]
    fn credit_activity_splits_code_and_issuer() {
        let issuer = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
        let row = to_statement_row(activity(
            Some("25.0"),
            Some(&format!("USDC:{issuer}")),
            Some("USDC"),
            Some(issuer),
        ));

        assert_eq!(row.asset_code, "USDC");
        assert_eq!(row.asset_issuer.as_deref(), Some(issuer));
    }

    #[test]
    fn missing_amount_serializes_as_null_not_zero() {
        let row = to_statement_row(activity(None, Some("native"), Some("XLM"), None));
        let json = serde_json::to_value(&row).unwrap();

        assert_eq!(row.amount, None);
        assert!(json["amount"].is_null());
        assert_ne!(json["amount"], serde_json::json!("0"));
    }

    #[test]
    fn legacy_rows_derive_asset_from_raw_string() {
        let native = to_statement_row(activity(Some("1"), Some("native"), None, None));
        assert_eq!(native.asset_code, "XLM");
        assert_eq!(native.asset_issuer, None);

        let issuer = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
        let credit = to_statement_row(activity(
            Some("1"),
            Some(&format!("USDC:{issuer}")),
            None,
            None,
        ));
        assert_eq!(credit.asset_code, "USDC");
        assert_eq!(credit.asset_issuer.as_deref(), Some(issuer));
    }

    #[test]
    fn normalized_columns_take_precedence_over_raw_asset() {
        let issuer = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
        let row = to_statement_row(activity(
            Some("1"),
            Some("native"),
            Some("USDC"),
            Some(issuer),
        ));
        assert_eq!(row.asset_code, "USDC");
        assert_eq!(row.asset_issuer.as_deref(), Some(issuer));
    }

    #[test]
    fn missing_asset_falls_back_to_unknown() {
        let row = to_statement_row(activity(Some("1"), None, None, None));
        assert_eq!(row.asset_code, "unknown");
        assert_eq!(row.asset_issuer, None);
    }
}
