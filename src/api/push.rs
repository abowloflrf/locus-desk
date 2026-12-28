use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};

use crate::{
    api::ApiJson,
    error::{AppError, AppResult},
    push::{self, DeliveryReport, NotificationPayload},
    state::AppState,
    workspace::SessionContext,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/push/status", get(status))
        .route("/push/subscriptions", post(subscribe).delete(unsubscribe))
        .route("/push/test", post(send_test))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PushStatusResponse {
    vapid_public_key: String,
    subscription_count: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SubscribeRequest {
    endpoint: String,
    p256dh: String,
    auth: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UnsubscribeRequest {
    endpoint: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SubscriptionCountResponse {
    subscription_count: i64,
}

async fn status(
    State(state): State<AppState>,
    context: SessionContext,
) -> AppResult<Json<PushStatusResponse>> {
    let now = state.clock().now().timestamp_millis();
    let vapid = push::ensure_vapid_keys(state.pool(), now).await?;
    let subscription_count =
        push::subscription_count(state.pool(), context.workspace_id, context.user_id).await?;
    Ok(Json(PushStatusResponse {
        vapid_public_key: vapid.public_key,
        subscription_count,
    }))
}

async fn subscribe(
    State(state): State<AppState>,
    context: SessionContext,
    ApiJson(input): ApiJson<SubscribeRequest>,
) -> AppResult<(StatusCode, Json<SubscriptionCountResponse>)> {
    let now = state.clock().now().timestamp_millis();
    let _ = push::ensure_vapid_keys(state.pool(), now).await?;
    let subscription_count = push::upsert_subscription(
        state.pool(),
        context.workspace_id,
        context.user_id,
        &input.endpoint,
        &input.p256dh,
        &input.auth,
        now,
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(SubscriptionCountResponse { subscription_count }),
    ))
}

async fn unsubscribe(
    State(state): State<AppState>,
    context: SessionContext,
    ApiJson(input): ApiJson<UnsubscribeRequest>,
) -> AppResult<Json<SubscriptionCountResponse>> {
    let subscription_count = push::delete_subscription(
        state.pool(),
        context.workspace_id,
        context.user_id,
        &input.endpoint,
    )
    .await?;
    Ok(Json(SubscriptionCountResponse { subscription_count }))
}

async fn send_test(
    State(state): State<AppState>,
    context: SessionContext,
) -> AppResult<Json<DeliveryReport>> {
    let count =
        push::subscription_count(state.pool(), context.workspace_id, context.user_id).await?;
    if count == 0 {
        return Err(AppError::validation(
            "Enable push notifications on this device first.",
        ));
    }
    let report = push::send_to_user(
        state.pool(),
        context.workspace_id,
        context.user_id,
        state.config().vapid_subject(),
        &NotificationPayload::test_notification(),
        state.clock().now().timestamp_millis(),
    )
    .await?;
    if report.sent == 0 {
        return Err(AppError::client(
            StatusCode::BAD_GATEWAY,
            "push_delivery_failed",
            "Unable to deliver the test notification. Try re-enabling notifications on this device.",
        ));
    }
    Ok(Json(report))
}
