use base64::Engine as _;
use chrono::{DateTime, Utc};
use lru::LruCache;
use serde::{Deserialize, Serialize};
<<<<<<< HEAD
use sqlx::{PgPool, Postgres, QueryBuilder, Row};
=======
use sqlx::{PgConnection, PgPool, Row};
>>>>>>> origin/main
use std::num::NonZeroUsize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

use crate::error::{ApiError, Result};

/// Page size constants
pub const DEFAULT_LIMIT: u32 = 20;
pub const MAX_LIMIT: u32 = 100;
pub const MIN_LIMIT: u32 = 1;

/// Activity record as stored in the database
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityRecord {
    pub id: Uuid,
    pub account_id: String,
    pub activity_type: String,
    pub amount: Option<String>,
    pub asset: Option<String>,
    /// Alphabetic asset code: "XLM" for native, or the credit-asset code (e.g. "USDC").
    pub asset_code: Option<String>,
    /// Issuing account address; NULL for native XLM.
    pub asset_issuer: Option<String>,
    pub counterparty: Option<String>,
    pub tx_hash: String,
    pub ledger_seq: i64,
    pub created_at: DateTime<Utc>,
    pub metadata: Option<serde_json::Value>,
}

/// Split a raw asset string into `(asset_code, asset_issuer)`.
///
/// | Input            | asset_code | asset_issuer  |
/// |------------------|------------|---------------|
/// | `"native"`       | `"XLM"`    | `None`        |
/// | `"USDC:GABC..."` | `"USDC"`   | `Some("GABC...")`|
/// | `None`           | `None`     | `None`        |
pub fn normalize_asset(asset: Option<&str>) -> (Option<String>, Option<String>) {
    match asset {
        None => (None, None),
        Some("native") => (Some("XLM".to_string()), None),
        Some(s) => {
            if let Some((code, issuer)) = s.split_once(':') {
                (Some(code.to_string()), Some(issuer.to_string()))
            } else {
                (Some(s.to_string()), None)
            }
        }
    }
}

/// Push the normalized asset filter onto an activity query.
///
/// The filter accepts the same shapes as [`normalize_asset`]: a bare code
/// (`USDC`, `XLM`), `native`, or the canonical `CODE:ISSUER` form. Matching on
/// `asset_code`/`asset_issuer` (the columns written on insert) makes
/// `?asset=USDC` match `USDC:G...` rows and `?asset=XLM` match native rows.
fn push_asset_filter(query: &mut QueryBuilder<Postgres>, asset: &str) {
    let (asset_code, asset_issuer) = normalize_asset(Some(asset));
    if let Some(code) = asset_code {
        query.push(" AND asset_code = ");
        query.push_bind(code);
    }
    if let Some(issuer) = asset_issuer {
        query.push(" AND asset_issuer = ");
        query.push_bind(issuer);
    }
}

/// Parameters for inserting a new activity record.
#[derive(Debug, Clone)]
pub struct InsertActivity {
    pub account_id: String,
    pub activity_type: String,
    pub amount: Option<String>,
    pub asset: Option<String>,
    pub counterparty: Option<String>,
    pub tx_hash: String,
    pub ledger_seq: i64,
    pub created_at: DateTime<Utc>,
    pub metadata: Option<serde_json::Value>,
}

/// Insert a single activity record, deriving `asset_code`/`asset_issuer`
/// from the raw `asset` string via [`normalize_asset`].
///
/// Idempotent on `(tx_hash, activity_type, ledger_seq)` (see migration
/// `007_add_ingest_idempotency_constraints.sql`) — re-inserting the same
/// activity (a worker restart replaying already-processed ledgers, or an
/// overlapping backfill range) is a no-op rather than a duplicate row.
/// Returns `None` when the row already existed.
pub async fn insert_activity(db: &mut PgConnection, params: &InsertActivity) -> Result<Option<Uuid>> {
    let (asset_code, asset_issuer) = normalize_asset(params.asset.as_deref());

    let id = Uuid::new_v4();
    let row = sqlx::query(
        "INSERT INTO account_activity \
         (id, account_id, activity_type, amount, asset, asset_code, asset_issuer, \
          counterparty, tx_hash, ledger_seq, created_at, metadata) \
         VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8, $9, $10, $11, $12) \
         ON CONFLICT (tx_hash, activity_type, ledger_seq) DO NOTHING \
         RETURNING id",
    )
    .bind(id)
    .bind(&params.account_id)
    .bind(&params.activity_type)
    .bind(&params.amount)
    .bind(&params.asset)
    .bind(&asset_code)
    .bind(&asset_issuer)
    .bind(&params.counterparty)
    .bind(&params.tx_hash)
    .bind(params.ledger_seq)
    .bind(params.created_at)
    .bind(&params.metadata)
    .fetch_optional(&mut *db)
    .await?;

    // A successful ingest write advances the checkpoint, so cached reads are stale.
    invalidate_account_response_cache();

    Ok(row.map(|r| r.get::<Uuid, _>("id")))
}

/// Filter options for activity queries
#[derive(Debug, Clone, Default)]
pub struct ActivityFilter {
    pub activity_type: Option<String>,
    pub operation_type: Option<String>,
    pub asset: Option<String>,
    pub counterparty: Option<String>,
    pub ledger_min: Option<i64>,
    pub ledger_max: Option<i64>,
    pub from_date: Option<DateTime<Utc>>,
    pub to_date: Option<DateTime<Utc>>,
}

/// Cursor pagination parameters
#[derive(Debug, Clone, Default)]
pub struct CursorPage {
    pub after: Option<String>,
    pub before: Option<String>,
    pub limit: Option<u32>,
}

/// Paginated result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageResult<T> {
    pub items: Vec<T>,
    pub has_next_page: bool,
    pub has_previous_page: bool,
    pub next_cursor: Option<String>,
    pub prev_cursor: Option<String>,
}

/// Decoded cursor structure
#[derive(Debug, Clone, Serialize, Deserialize)]
struct DecodedCursor {
    t: String, // ISO8601 timestamp
    i: String, // UUID as string
}

/// Encode cursor from created_at and id
fn encode_cursor(created_at: DateTime<Utc>, id: Uuid) -> String {
    let cursor = DecodedCursor {
        t: created_at.to_rfc3339(),
        i: id.to_string(),
    };
    let json = serde_json::to_string(&cursor).expect("Failed to serialize cursor");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)
}

/// Parse the timestamp stored in a keyset cursor as an RFC 3339 instant.
///
/// Binding a `DateTime<Utc>` lets sqlx send a `timestamptz` parameter. Binding
/// the raw cursor string made Postgres compare `timestamptz` with `text`
/// (error 42883), which surfaced as a 500 response (#1773).
fn parse_cursor_timestamp(value: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| ApiError::InvalidCursor("Invalid timestamp in cursor".to_string()))
}

#[cfg(test)]
mod cursor_timestamp_tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn parses_rfc3339_cursor_timestamp() {
        let parsed = parse_cursor_timestamp("2024-01-15T10:30:00Z").expect("valid timestamp");
        assert_eq!(
            parsed,
            Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap()
        );
    }

    #[test]
    fn parses_offset_timestamps_in_utc() {
        let parsed =
            parse_cursor_timestamp("2024-01-15T12:30:00.500+02:00").expect("valid timestamp");
        assert_eq!(
            parsed,
            Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap()
                + chrono::Duration::milliseconds(500)
        );
    }

    #[test]
    fn rejects_invalid_cursor_timestamps() {
        assert!(matches!(
            parse_cursor_timestamp("not-a-timestamp"),
            Err(ApiError::InvalidCursor(_))
        ));
    }
}

/// Decode cursor to extract created_at and id
fn decode_cursor(cursor: &str) -> Result<DecodedCursor> {
    if cursor.trim().is_empty() {
        return Err(ApiError::InvalidCursor(
            "Cursor cannot be empty".to_string(),
        ));
    }

    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(cursor)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(cursor))
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(cursor))
        .or_else(|_| base64::engine::general_purpose::STANDARD.decode(cursor))
        .map_err(|_| ApiError::InvalidCursor("Invalid base64 encoding".to_string()))?;

    let json_str = std::str::from_utf8(&decoded)
        .map_err(|_| ApiError::InvalidCursor("Invalid UTF-8 sequence in cursor".to_string()))?;

    let cursor_obj: DecodedCursor = serde_json::from_str(json_str)
        .map_err(|_| ApiError::InvalidCursor("Invalid JSON structure in cursor".to_string()))?;

    // Validate UUID format
    if Uuid::parse_str(&cursor_obj.i).is_err() {
        return Err(ApiError::InvalidCursor(
            "Invalid UUID in cursor".to_string(),
        ));
    }

    // Validate timestamp format
    if DateTime::parse_from_rfc3339(&cursor_obj.t).is_err() {
        return Err(ApiError::InvalidCursor(
            "Invalid timestamp format in cursor".to_string(),
        ));
    }

    Ok(cursor_obj)
}

/// Bound on cached account responses. Issue #1551.
pub const ACCOUNT_RESPONSE_CACHE_CAPACITY: usize = 10_000;

/// Identical account reads within this window are served from memory.
const ACCOUNT_RESPONSE_CACHE_TTL: Duration = Duration::from_secs(5);

struct CacheEntry {
    serialized: String,
    stored_at: Instant,
}

/// LRU cache of serialized account query responses.
struct AccountResponseCache {
    entries: LruCache<String, CacheEntry>,
}

impl AccountResponseCache {
    fn new(capacity: usize) -> Self {
        let capacity = NonZeroUsize::new(capacity.max(1)).expect("capacity is non-zero");
        Self {
            entries: LruCache::new(capacity),
        }
    }

    fn get(&mut self, key: &str, now: Instant) -> Option<String> {
        let entry = self.entries.peek(key)?;
        let expired = now.saturating_duration_since(entry.stored_at) >= ACCOUNT_RESPONSE_CACHE_TTL;
        if expired {
            self.entries.pop(key);
            return None;
        }
        self.entries.get(key).map(|entry| entry.serialized.clone())
    }

    fn insert(&mut self, key: String, serialized: String, now: Instant) {
        self.entries.put(
            key,
            CacheEntry {
                serialized,
                stored_at: now,
            },
        );
    }

    fn invalidate_all(&mut self) {
        self.entries.clear();
    }
}

fn response_cache() -> &'static Mutex<AccountResponseCache> {
    static CACHE: OnceLock<Mutex<AccountResponseCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(AccountResponseCache::new(ACCOUNT_RESPONSE_CACHE_CAPACITY)))
}

fn account_activity_cache_key(
    account_id: &str,
    filter: &ActivityFilter,
    page: &CursorPage,
    limit: u32,
) -> String {
    format!(
        "{account_id}|{}|{}|{}|{:?}|{:?}|{:?}|{:?}|{}|{}|{limit}",
        filter.activity_type.as_deref().unwrap_or(""),
        filter.asset.as_deref().unwrap_or(""),
        filter.counterparty.as_deref().unwrap_or(""),
        filter.ledger_min,
        filter.ledger_max,
        filter.from_date.map(|ts| ts.timestamp_millis()),
        filter.to_date.map(|ts| ts.timestamp_millis()),
        page.after.as_deref().unwrap_or(""),
        page.before.as_deref().unwrap_or(""),
    )
}

fn read_cached_account_activity(key: &str) -> Option<PageResult<ActivityRecord>> {
    let serialized = {
        let mut cache = response_cache()
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        cache.get(key, Instant::now())?
    };
    serde_json::from_str(&serialized).ok()
}

fn store_cached_account_activity(key: &str, page: &PageResult<ActivityRecord>) {
    let Ok(serialized) = serde_json::to_string(page) else {
        return;
    };
    let mut cache = response_cache()
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    cache.insert(key.to_string(), serialized, Instant::now());
}

/// Drop cached account responses after an ingest checkpoint write.
pub fn invalidate_account_response_cache() {
    let mut cache = response_cache()
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    cache.invalidate_all();
}

/// Get account activity with cursor pagination and filters
pub async fn get_account_activity(
    db: &PgPool,
    account_id: &str,
    filter: &ActivityFilter,
    page: &CursorPage,
) -> Result<PageResult<ActivityRecord>> {
    // Validate cursor parameters
    if page.after.is_some() && page.before.is_some() {
        return Err(ApiError::InvalidFilter(
            "cannot specify both cursor_after and cursor_before".to_string(),
        ));
    }

    // Validate limit
    let limit = page.limit.unwrap_or(DEFAULT_LIMIT);
    let limit = limit.clamp(MIN_LIMIT, MAX_LIMIT);
    let effective_limit = limit as i64;

    // Decode cursor if provided
    let decoded_after = if let Some(cursor) = &page.after {
        Some(decode_cursor(cursor)?)
    } else {
        None
    };

    let decoded_before = if let Some(cursor) = &page.before {
        Some(decode_cursor(cursor)?)
    } else {
        None
    };

    let cache_key = account_activity_cache_key(account_id, filter, page, limit);
    if let Some(cached) = read_cached_account_activity(&cache_key) {
        return Ok(cached);
    }

    // Build query dynamically using QueryBuilder
    let mut query = sqlx::query_builder::QueryBuilder::new(
        "SELECT id, account_id, activity_type, amount, asset, asset_code, asset_issuer, counterparty, tx_hash, ledger_seq, created_at, metadata FROM account_activity WHERE account_id = ",
    );
    query.push_bind(account_id);

    // Apply cursor condition (keyset pagination)
    if let Some(ref decoded) = decoded_after {
        query.push(" AND (created_at, id) < (");
        query.push_bind(parse_cursor_timestamp(&decoded.t)?);
        query.push(", ");
        query.push_bind(
            Uuid::parse_str(&decoded.i)
                .map_err(|_| ApiError::InvalidCursor("Invalid UUID in cursor".to_string()))?,
        );
        query.push(")");
    } else if let Some(ref decoded) = decoded_before {
        query.push(" AND (created_at, id) > (");
        query.push_bind(parse_cursor_timestamp(&decoded.t)?);
        query.push(", ");
        query.push_bind(
            Uuid::parse_str(&decoded.i)
                .map_err(|_| ApiError::InvalidCursor("Invalid UUID in cursor".to_string()))?,
        );
        query.push(")");
    }

    // Apply filters
    let op_type_filter = filter
        .operation_type
        .as_ref()
        .or(filter.activity_type.as_ref());
    if let Some(activity_type) = op_type_filter {
        query.push(" AND activity_type = ");
        query.push_bind(activity_type);
    }

    if let Some(ref asset) = filter.asset {
<<<<<<< HEAD
        push_asset_filter(&mut query, asset);
=======
        let (asset_code, asset_issuer) = if asset == "native" {
            ("XLM", None)
        } else if let Some((code, issuer)) = asset.split_once(':') {
            (code, Some(issuer))
        } else {
            (asset.as_str(), None)
        };
        query.push(" AND asset_code = ");
        query.push_bind(asset_code);
        if let Some(issuer) = asset_issuer {
            query.push(" AND asset_issuer = ");
            query.push_bind(issuer);
        }
>>>>>>> origin/main
    }

    if let Some(ref counterparty) = filter.counterparty {
        query.push(" AND counterparty = ");
        query.push_bind(counterparty);
    }

    if let Some(ledger_min) = filter.ledger_min {
        query.push(" AND ledger_seq >= ");
        query.push_bind(ledger_min);
    }

    if let Some(ledger_max) = filter.ledger_max {
        query.push(" AND ledger_seq <= ");
        query.push_bind(ledger_max);
    }

    if let Some(from_date) = filter.from_date {
        query.push(" AND created_at >= ");
        query.push_bind(from_date);
    }

    if let Some(to_date) = filter.to_date {
        query.push(" AND created_at <= ");
        query.push_bind(to_date);
    }

    // Backward pagination asks for rows newer than the cursor. Query them in
    // ascending order so LIMIT keeps the rows closest to the cursor, then
    // reverse the page back into descending order for the response.
    let is_backward = decoded_before.is_some();

    // Order by and limit
    if is_backward {
        query.push(" ORDER BY created_at ASC, id ASC LIMIT ");
    } else {
        query.push(" ORDER BY created_at DESC, id DESC LIMIT ");
    }
    query.push(effective_limit + 1); // Fetch one extra to detect next page

    // Build and execute query — parameters are already bound via push_bind above.
    let rows = query.build().fetch_all(db).await?;

    let map_row = |row: &sqlx::postgres::PgRow| ActivityRecord {
        id: row.get("id"),
        account_id: row.get("account_id"),
        activity_type: row.get("activity_type"),
        amount: row.get("amount"),
        asset: row.get("asset"),
        asset_code: row.get("asset_code"),
        asset_issuer: row.get("asset_issuer"),
        counterparty: row.get("counterparty"),
        tx_hash: row.get("tx_hash"),
        ledger_seq: row.get("ledger_seq"),
        created_at: row.get("created_at"),
        metadata: row.get("metadata"),
    };

    let mapped_rows: Vec<ActivityRecord> = rows.iter().map(map_row).collect();
    let (items, has_next_page, next_cursor, has_previous_page, prev_cursor) = build_activity_page(
        mapped_rows,
        effective_limit as usize,
        is_backward,
        decoded_after.is_some(),
    );

    let result = PageResult {
        items,
        has_next_page,
        has_previous_page,
        next_cursor,
        prev_cursor,
    };
    store_cached_account_activity(&cache_key, &result);
    Ok(result)
}

fn build_activity_page(
    mut rows: Vec<ActivityRecord>,
    limit: usize,
    is_backward: bool,
    has_after_cursor: bool,
) -> (
    Vec<ActivityRecord>,
    bool,
    Option<String>,
    bool,
    Option<String>,
) {
    let has_more_rows = rows.len() > limit;

    if is_backward {
        let mut page: Vec<ActivityRecord> = if has_more_rows {
            rows.drain(..limit).collect()
        } else {
            rows
        };
        page.reverse();
        let has_previous_page = has_more_rows;
        let prev_cursor = has_previous_page
            .then(|| {
                page.first()
                    .map(|item| encode_cursor(item.created_at, item.id))
            })
            .flatten();
        let has_next_page = !page.is_empty();
        let next_cursor = has_next_page
            .then(|| {
                page.last()
                    .map(|item| encode_cursor(item.created_at, item.id))
            })
            .flatten();
        (
            page,
            has_next_page,
            next_cursor,
            has_previous_page,
            prev_cursor,
        )
    } else {
        if has_more_rows {
            rows.truncate(limit);
        }
        let has_next_page = has_more_rows;
        let next_cursor = has_next_page
            .then(|| {
                rows.last()
                    .map(|item| encode_cursor(item.created_at, item.id))
            })
            .flatten();
        let prev_cursor = has_after_cursor
            .then(|| {
                rows.first()
                    .map(|item| encode_cursor(item.created_at, item.id))
            })
            .flatten();
        let has_previous_page = prev_cursor.is_some();
        (
            rows,
            has_next_page,
            next_cursor,
            has_previous_page,
            prev_cursor,
        )
    }
}

/// Get a single activity by ID, scoped to account_id
pub async fn get_activity_by_id(
    db: &PgPool,
    account_id: &str,
    activity_id: &Uuid,
) -> Result<Option<ActivityRecord>> {
    let row = sqlx::query(
        "SELECT id, account_id, activity_type, amount, asset, asset_code, asset_issuer, counterparty, tx_hash, ledger_seq, created_at, metadata
         FROM account_activity
         WHERE id = $1 AND account_id = $2",
    )
    .bind(activity_id)
    .bind(account_id)
    .fetch_optional(db)
    .await?;

    Ok(row.map(|r| ActivityRecord {
        id: r.get("id"),
        account_id: r.get("account_id"),
        activity_type: r.get("activity_type"),
        amount: r.get("amount"),
        asset: r.get("asset"),
        asset_code: r.get("asset_code"),
        asset_issuer: r.get("asset_issuer"),
        counterparty: r.get("counterparty"),
        tx_hash: r.get("tx_hash"),
        ledger_seq: r.get("ledger_seq"),
        created_at: r.get("created_at"),
        metadata: r.get("metadata"),
    }))
}

/// Get distinct activity types for an account
pub async fn get_activity_types(db: &PgPool, account_id: &str) -> Result<Vec<String>> {
    let rows = sqlx::query(
        "SELECT DISTINCT activity_type FROM account_activity WHERE account_id = $1 ORDER BY activity_type",
    )
    .bind(account_id)
    .fetch_all(db)
    .await?;

    let types: Vec<String> = rows.iter().map(|r| r.get("activity_type")).collect();

    if types.is_empty() {
        return Err(ApiError::NotFound);
    }

    Ok(types)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    // ── normalize_asset ───────────────────────────────────────────────────────

    #[test]
    fn normalize_asset_none_returns_none_pair() {
        assert_eq!(normalize_asset(None), (None, None));
    }

    #[test]
    fn normalize_asset_native_returns_xlm_no_issuer() {
        assert_eq!(
            normalize_asset(Some("native")),
            (Some("XLM".to_string()), None)
        );
    }

    #[test]
    fn normalize_asset_credit_splits_code_and_issuer() {
        let issuer = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
        let asset = format!("USDC:{issuer}");
        assert_eq!(
            normalize_asset(Some(&asset)),
            (Some("USDC".to_string()), Some(issuer.to_string()))
        );
    }

    #[test]
    fn normalize_asset_bare_code_no_issuer() {
        assert_eq!(
            normalize_asset(Some("XLM")),
            (Some("XLM".to_string()), None)
        );
    }

    #[test]
    fn normalize_asset_empty_string_returns_some_empty() {
        let (code, issuer) = normalize_asset(Some(""));
        assert_eq!(code, Some("".to_string()));
        assert_eq!(issuer, None);
    }

    #[test]
    fn normalize_asset_multiple_colons_only_splits_first() {
        let asset = "CODE:ISSUER:EXTRA";
        let (code, issuer) = normalize_asset(Some(asset));
        assert_eq!(code, Some("CODE".to_string()));
        assert_eq!(issuer, Some("ISSUER:EXTRA".to_string()));
    }

    // ── asset filter ──────────────────────────────────────────────────────────

    fn asset_filter_sql(asset: &str) -> String {
        let mut query = QueryBuilder::<Postgres>::new("SELECT 1 FROM account_activity WHERE 1 = 1");
        push_asset_filter(&mut query, asset);
        query.into_string()
    }

    #[test]
    fn asset_filter_matches_normalized_code_for_bare_code() {
        let sql = asset_filter_sql("USDC");
        assert!(sql.contains("asset_code = $1"), "{sql}");
        assert!(!sql.contains("asset_issuer"), "{sql}");
        assert!(!sql.contains(" AND asset = "), "{sql}");
    }

    #[test]
    fn asset_filter_matches_native_code_for_native_and_xlm() {
        for asset in ["native", "XLM"] {
            let sql = asset_filter_sql(asset);
            assert!(sql.contains("asset_code = $1"), "{asset}: {sql}");
            assert!(!sql.contains("asset_issuer"), "{asset}: {sql}");
        }
    }

    #[test]
    fn asset_filter_binds_code_and_issuer_for_canonical_form() {
        let issuer = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
        let sql = asset_filter_sql(&format!("USDC:{issuer}"));
        assert!(sql.contains("asset_code = $1"), "{sql}");
        assert!(sql.contains("asset_issuer = $2"), "{sql}");
    }

    // ── cursor encoding ───────────────────────────────────────────────────────

    #[test]
    fn test_encode_decode_cursor_roundtrip() {
        let created_at = Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap();
        let id = Uuid::new_v4();

        let encoded = encode_cursor(created_at, id);
        let decoded = decode_cursor(&encoded).unwrap();

        assert_eq!(decoded.t, created_at.to_rfc3339());
        assert_eq!(decoded.i, id.to_string());
    }

    #[test]
    fn test_encode_cursor_produces_base64url() {
        let created_at = Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap();
        let id = Uuid::new_v4();

        let encoded = encode_cursor(created_at, id);

        // Should be base64url (no '+', '/', or '=' padding)
        assert!(!encoded.contains('+'));
        assert!(!encoded.contains('/'));
        assert!(!encoded.contains('='));

        // Should be decodable
        assert!(decode_cursor(&encoded).is_ok());
    }

    #[test]
    fn test_decode_invalid_cursor_returns_error() {
        // Malformed base64
        assert!(decode_cursor("not-valid-base64!!!").is_err());

        // Valid base64 but invalid JSON
        assert!(decode_cursor("aGVsbG8=").is_err());

        // Valid JSON but missing fields
        assert!(decode_cursor("e30=").is_err());
    }

    #[test]
    fn test_decode_cursor_empty_string_returns_error() {
        assert!(decode_cursor("").is_err());
    }

    #[test]
    fn test_decode_cursor_invalid_json_structure() {
        // Base64 of: {"t": "2024-01-15T10:30:00Z"}  (missing "i")
        let incomplete = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(r#"{"t": "2024-01-15T10:30:00Z"}"#);
        assert!(decode_cursor(&incomplete).is_err());
    }

    #[test]
    fn test_cursor_datetime_preserves_timezone() {
        // Create cursor with UTC timestamp
        let created_at = Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap();
        let id = Uuid::new_v4();

        let encoded = encode_cursor(created_at, id);
        let decoded = decode_cursor(&encoded).unwrap();

        // Verify timezone offset preserved in RFC 3339 format
        assert!(
            decoded.t.ends_with('Z') || decoded.t.contains('+') || decoded.t.contains("-00:00")
        );
    }

    // ── Limit validation ──────────────────────────────────────────────────────

    #[test]
    fn test_limit_clamping_below_min() {
        // Verify constant is correct
        assert_eq!(MIN_LIMIT, 1);
        // Limit 0 should clamp to 1
        let clamped = 0u32.clamp(MIN_LIMIT, MAX_LIMIT);
        assert_eq!(clamped, MIN_LIMIT);
    }

    #[test]
    fn test_limit_clamping_above_max() {
        // Verify constant is correct
        assert_eq!(MAX_LIMIT, 100);
        // Limit 500 should clamp to 100
        let clamped = 500u32.clamp(MIN_LIMIT, MAX_LIMIT);
        assert_eq!(clamped, MAX_LIMIT);
    }

    #[test]
    fn test_limit_within_range_not_clamped() {
        let limit = 50u32;
        let clamped = limit.clamp(MIN_LIMIT, MAX_LIMIT);
        assert_eq!(clamped, 50);
    }

    #[test]
    fn test_default_limit_value() {
        assert_eq!(DEFAULT_LIMIT, 20);
    }

    // ── Filter validation ─────────────────────────────────────────────────────

    #[test]
    fn test_activity_filter_all_fields_optional() {
        let filter = ActivityFilter::default();
        assert!(filter.activity_type.is_none());
        assert!(filter.asset.is_none());
        assert!(filter.counterparty.is_none());
        assert!(filter.ledger_min.is_none());
        assert!(filter.ledger_max.is_none());
        assert!(filter.from_date.is_none());
        assert!(filter.to_date.is_none());
    }

    #[test]
    fn test_cursor_page_all_fields_optional() {
        let page = CursorPage::default();
        assert!(page.after.is_none());
        assert!(page.before.is_none());
        assert!(page.limit.is_none());
    }

    // ── Pagination detection logic ────────────────────────────────────────────

    #[test]
    fn test_has_next_page_detection() {
        // If we fetch limit + 1 rows and got limit + 1, has_next_page should be true
        let effective_limit = 10;
        let rows_fetched = 11; // limit + 1
        let has_next = rows_fetched > effective_limit;
        assert!(has_next);
    }

    #[test]
    fn test_no_next_page_when_fewer_rows_than_limit_plus_one() {
        let effective_limit = 10;
        let rows_fetched = 10; // exactly limit
        let has_next = rows_fetched > effective_limit;
        assert!(!has_next);
    }

    // ── Record structure validation ───────────────────────────────────────────

    #[test]
    fn test_activity_record_clone() {
        let record = ActivityRecord {
            id: Uuid::new_v4(),
            account_id: "GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890".to_string(),
            activity_type: "payment".to_string(),
            amount: Some("100.0000000".to_string()),
            asset: Some("native".to_string()),
            asset_code: Some("XLM".to_string()),
            asset_issuer: None,
            counterparty: Some("GXYZ1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890AB".to_string()),
            tx_hash: "abc123".to_string(),
            ledger_seq: 47290343,
            created_at: Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 0).unwrap(),
            metadata: None,
        };

        let cloned = record.clone();
        assert_eq!(record.id, cloned.id);
        assert_eq!(record.account_id, cloned.account_id);
    }

    #[test]
    fn cached_account_response_is_reused_within_ttl() {
        use std::time::{Duration, Instant};

        let mut cache = super::AccountResponseCache::new(ACCOUNT_RESPONSE_CACHE_CAPACITY);
        let now = Instant::now();
        let key = "GABC|default";
        let payload = r#"{"items":[],"has_next_page":false,"has_previous_page":false,"next_cursor":null,"prev_cursor":null}"#;

        assert!(cache.get(key, now).is_none());
        cache.insert(key.to_string(), payload.to_string(), now);

        assert_eq!(cache.get(key, now).as_deref(), Some(payload));
        assert_eq!(
            cache.get(key, now + Duration::from_secs(4)).as_deref(),
            Some(payload)
        );
        assert!(cache.get(key, now + Duration::from_secs(5)).is_none());
    }

    #[test]
    fn ingest_checkpoint_invalidates_cached_account_responses() {
        use std::time::Instant;

        let mut cache = super::AccountResponseCache::new(4);
        let now = Instant::now();
        cache.insert("acct".to_string(), "1".to_string(), now);
        cache.invalidate_all();
        assert!(cache.get("acct", now).is_none());
    }

    fn sample_activity(index: i64) -> super::ActivityRecord {
        use chrono::{Duration, TimeZone, Utc};
        use uuid::Uuid;

        super::ActivityRecord {
            id: Uuid::from_u128(index as u128),
            account_id: "GACCOUNT".to_string(),
            activity_type: "transfer".to_string(),
            amount: None,
            asset: None,
            asset_code: None,
            asset_issuer: None,
            counterparty: None,
            tx_hash: format!("tx-{index}"),
            ledger_seq: index,
            created_at: Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap()
                + Duration::seconds(index),
            metadata: None,
        }
    }

    #[test]
    fn backward_page_returns_rows_immediately_before_cursor() {
        // Query returns rows newer than the cursor in ascending order.
        let rows: Vec<_> = (16..=26).map(sample_activity).collect();
        let (items, has_next, next_cursor, has_prev, prev_cursor) =
            super::build_activity_page(rows, 10, true, false);

        let ids: Vec<i64> = items.iter().map(|item| item.ledger_seq).collect();
        assert_eq!(ids, (16..=25).rev().collect::<Vec<_>>());
        assert!(has_prev);
        assert_eq!(
            prev_cursor,
            Some(super::encode_cursor(items[0].created_at, items[0].id))
        );
        assert!(has_next);
        assert_eq!(
            next_cursor,
            Some(super::encode_cursor(items[9].created_at, items[9].id))
        );
    }

    #[test]
    fn backward_page_reports_no_previous_page_at_the_start() {
        let rows: Vec<_> = (26..=35).map(sample_activity).collect();
        let (items, has_next, next_cursor, has_prev, prev_cursor) =
            super::build_activity_page(rows, 10, true, false);

        let ids: Vec<i64> = items.iter().map(|item| item.ledger_seq).collect();
        assert_eq!(ids, (26..=35).rev().collect::<Vec<_>>());
        assert!(!has_prev);
        assert!(prev_cursor.is_none());
        assert!(has_next);
        assert_eq!(
            next_cursor,
            Some(super::encode_cursor(items[9].created_at, items[9].id))
        );
    }

    #[test]
    fn forward_page_keeps_cursor_metadata() {
        let rows: Vec<_> = (6..=15).rev().map(sample_activity).collect();
        let (items, has_next, next_cursor, has_prev, prev_cursor) =
            super::build_activity_page(rows, 10, false, true);

        let ids: Vec<i64> = items.iter().map(|item| item.ledger_seq).collect();
        assert_eq!(ids, (6..=15).rev().collect::<Vec<_>>());
        assert!(!has_next);
        assert!(next_cursor.is_none());
        assert!(has_prev);
        assert_eq!(
            prev_cursor,
            Some(super::encode_cursor(items[0].created_at, items[0].id))
        );
    }

    #[test]
    fn account_response_cache_is_bounded_to_ten_thousand() {
        use std::time::Instant;

        assert_eq!(ACCOUNT_RESPONSE_CACHE_CAPACITY, 10_000);
        let mut cache = super::AccountResponseCache::new(2);
        let now = Instant::now();
        cache.insert("a".to_string(), "1".to_string(), now);
        cache.insert("b".to_string(), "2".to_string(), now);
        cache.insert("c".to_string(), "3".to_string(), now);
        assert!(cache.get("a", now).is_none());
        assert_eq!(cache.get("c", now).as_deref(), Some("3"));
    }
}
