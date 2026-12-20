use std::time::Instant;

use axum::{
    Json, Router,
    extract::State,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};

use crate::{
    api::ApiJson,
    error::{AppError, AppResult},
    state::AppState,
    translation::Settings,
    workspace::RequestContext,
};

const MAX_CONCURRENCY: i64 = 32;
const MIN_INPUT_CHARACTERS: i64 = 32;
const MAX_INPUT_CHARACTERS: i64 = 16_384;
const MAX_OUTPUT_TOKENS: i64 = 16_384;
const MAX_TIMEOUT_SECONDS: i64 = 300;

const TEST_TITLE: &str = "Inference performance";
const TEST_URL: &str = "https://example.org/inference";
const TEST_SECTION: &str = "KV cache";
const TEST_TEXT: &str = "The KV cache stores previously computed tensors.";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/settings/translation", get(read).put(save))
        .route("/settings/translation/test", post(test_connection))
}

pub(crate) async fn load(
    pool: &sqlx::SqlitePool,
    workspace_id: i64,
    user_id: i64,
) -> AppResult<Option<Settings>> {
    Ok(sqlx::query_as::<_, Settings>(
        "SELECT base_url, model, api_key, max_concurrency,
                max_input_characters, max_output_tokens, timeout_seconds
         FROM translation_settings
         WHERE workspace_id = ? AND user_id = ?",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsResponse {
    #[serde(flatten)]
    settings: Settings,
    has_api_key: bool,
}

impl From<Settings> for SettingsResponse {
    fn from(settings: Settings) -> Self {
        Self {
            has_api_key: !settings.api_key.is_empty(),
            settings,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveSettings {
    base_url: String,
    model: String,
    api_key: Option<String>,
    max_concurrency: i64,
    max_input_characters: i64,
    max_output_tokens: i64,
    timeout_seconds: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TestResult {
    latency_ms: u128,
}

pub(super) async fn apply_service_limit(
    pool: &sqlx::SqlitePool,
    settings: &mut Settings,
) -> AppResult<()> {
    let limit: Option<i64> = sqlx::query_scalar(
        "SELECT MIN(max_concurrency) FROM translation_settings WHERE base_url = ?",
    )
    .bind(&settings.base_url)
    .fetch_one(pool)
    .await?;
    if let Some(limit) = limit {
        settings.max_concurrency = settings.max_concurrency.min(limit);
    }
    Ok(())
}

async fn read(
    State(state): State<AppState>,
    context: RequestContext,
) -> AppResult<Json<Option<SettingsResponse>>> {
    let settings = load(state.pool(), context.workspace_id, context.user_id).await?;
    Ok(Json(settings.map(SettingsResponse::from)))
}

async fn save(
    State(state): State<AppState>,
    context: RequestContext,
    ApiJson(input): ApiJson<SaveSettings>,
) -> AppResult<Json<SettingsResponse>> {
    let settings =
        prepare_settings(state.pool(), context.workspace_id, context.user_id, &input).await?;
    sqlx::query(
        "INSERT INTO translation_settings (
             workspace_id, user_id, base_url, model, api_key,
             max_concurrency, max_input_characters, max_output_tokens,
             timeout_seconds
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET
             base_url = excluded.base_url,
             model = excluded.model,
             api_key = excluded.api_key,
             max_concurrency = excluded.max_concurrency,
             max_input_characters = excluded.max_input_characters,
             max_output_tokens = excluded.max_output_tokens,
             timeout_seconds = excluded.timeout_seconds",
    )
    .bind(context.workspace_id)
    .bind(context.user_id)
    .bind(&settings.base_url)
    .bind(&settings.model)
    .bind(&settings.api_key)
    .bind(settings.max_concurrency)
    .bind(settings.max_input_characters)
    .bind(settings.max_output_tokens)
    .bind(settings.timeout_seconds)
    .execute(state.pool())
    .await?;
    Ok(Json(SettingsResponse::from(settings)))
}

async fn test_connection(
    State(state): State<AppState>,
    context: RequestContext,
    ApiJson(input): ApiJson<SaveSettings>,
) -> AppResult<Json<TestResult>> {
    let mut settings =
        prepare_settings(state.pool(), context.workspace_id, context.user_id, &input).await?;
    apply_service_limit(state.pool(), &mut settings).await?;
    let started = Instant::now();
    state
        .translations()
        .client
        .translate(
            &settings,
            "zh-CN",
            TEST_TITLE,
            TEST_URL,
            TEST_SECTION,
            TEST_TEXT,
        )
        .await?;
    Ok(Json(TestResult {
        latency_ms: started.elapsed().as_millis(),
    }))
}

async fn prepare_settings(
    pool: &sqlx::SqlitePool,
    workspace_id: i64,
    user_id: i64,
    input: &SaveSettings,
) -> AppResult<Settings> {
    let mut settings = validate_settings(input)?;
    if input.api_key.is_none() {
        // Never carry a stored credential across to a different endpoint.
        settings.api_key = load(pool, workspace_id, user_id)
            .await?
            .filter(|saved| saved.base_url == settings.base_url)
            .map_or_else(String::new, |saved| saved.api_key);
    }
    Ok(settings)
}

fn validate_settings(input: &SaveSettings) -> AppResult<Settings> {
    let base_url = input.base_url.trim().trim_end_matches('/');
    let url = url::Url::parse(base_url)
        .map_err(|_| AppError::validation("Enter a valid HTTP or HTTPS base URL."))?;
    if base_url.len() > 2048
        || !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(AppError::validation(
            "Use an HTTP or HTTPS base URL without credentials, query parameters, or fragments.",
        ));
    }
    let model = input.model.trim();
    if model.is_empty() || model.len() > 200 || model.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter a model name of up to 200 bytes without control characters.",
        ));
    }
    let api_key = input.api_key.as_deref().map(str::trim);
    if api_key.is_some_and(|key| key.len() > 8192 || key.chars().any(char::is_control)) {
        return Err(AppError::validation(
            "The API key is too long or contains control characters.",
        ));
    }
    if !(1..=MAX_CONCURRENCY).contains(&input.max_concurrency) {
        return Err(AppError::validation(format!(
            "Max concurrency must be between 1 and {MAX_CONCURRENCY}."
        )));
    }
    if !(MIN_INPUT_CHARACTERS..=MAX_INPUT_CHARACTERS).contains(&input.max_input_characters) {
        return Err(AppError::validation(format!(
            "Max input characters must be between {MIN_INPUT_CHARACTERS} and {MAX_INPUT_CHARACTERS}."
        )));
    }
    if !(1..=MAX_OUTPUT_TOKENS).contains(&input.max_output_tokens) {
        return Err(AppError::validation(format!(
            "Max output tokens must be between 1 and {MAX_OUTPUT_TOKENS}."
        )));
    }
    if !(1..=MAX_TIMEOUT_SECONDS).contains(&input.timeout_seconds) {
        return Err(AppError::validation(format!(
            "Timeout must be between 1 and {MAX_TIMEOUT_SECONDS} seconds."
        )));
    }
    Ok(Settings {
        base_url: url.as_str().trim_end_matches('/').to_owned(),
        model: model.to_owned(),
        api_key: api_key.unwrap_or_default().to_owned(),
        max_concurrency: input.max_concurrency,
        max_input_characters: input.max_input_characters,
        max_output_tokens: input.max_output_tokens,
        timeout_seconds: input.timeout_seconds,
    })
}
