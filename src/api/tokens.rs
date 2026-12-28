use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{delete, get},
};
use serde::Deserialize;

use crate::{
    api::ApiJson,
    auth::{self, ApiToken},
    error::AppResult,
    state::AppState,
    workspace::SessionContext,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tokens", get(list).post(create))
        .route("/tokens/{uid}", delete(revoke))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateTokenRequest {
    name: String,
}

async fn list(
    State(state): State<AppState>,
    context: SessionContext,
) -> AppResult<Json<Vec<ApiToken>>> {
    let tokens = auth::list_api_tokens(state.pool(), context.workspace_id, context.user_id).await?;
    Ok(Json(tokens))
}

async fn create(
    State(state): State<AppState>,
    context: SessionContext,
    ApiJson(request): ApiJson<CreateTokenRequest>,
) -> AppResult<(StatusCode, Json<ApiToken>)> {
    let token = auth::create_api_token(
        state.pool(),
        context.workspace_id,
        context.user_id,
        &request.name,
        state.clock().now().timestamp_millis(),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(token)))
}

async fn revoke(
    State(state): State<AppState>,
    context: SessionContext,
    Path(uid): Path<String>,
) -> AppResult<StatusCode> {
    auth::delete_api_token(state.pool(), context.workspace_id, context.user_id, &uid).await?;
    Ok(StatusCode::NO_CONTENT)
}
