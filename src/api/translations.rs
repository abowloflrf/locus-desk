use std::{collections::HashMap, sync::Arc};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use serde::{Deserialize, Serialize};

use super::{ApiJson, translation_settings};
use crate::{
    clock::timestamp_millis,
    error::{AppError, AppResult},
    hash::sha256_hex,
    library,
    state::AppState,
    translation::{
        DEFAULT_PROMPT_TEMPLATE, DEFAULT_REPEAT_PENALTY, DEFAULT_TEMPERATURE, DEFAULT_TOP_K,
        DEFAULT_TOP_P, Prepared, Settings, segments::Segment,
    },
    workspace::RequestContext,
};

pub fn router() -> Router<AppState> {
    Router::new().route("/library/{uid}/translations", get(manifest).post(translate))
}

fn digest(value: impl Serialize) -> String {
    sha256_hex(&serde_json::to_vec(&value).expect("serializable translation key"))
}

fn shortened(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(256)
        .collect()
}

fn article_url(urls: &[&str]) -> String {
    urls.iter()
        .filter_map(|raw| url::Url::parse(raw).ok())
        .find(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
        .map(|url| {
            url.scheme().to_owned()
                + "://"
                + &url[url::Position::BeforeHost..url::Position::AfterPath]
        })
        .unwrap_or_default()
        .chars()
        .take(512)
        .collect()
}

#[derive(sqlx::FromRow)]
struct Article {
    object_id: i64,
    content_version: i64,
    title: String,
    original_url: String,
    normalized_url: String,
    canonical_url: Option<String>,
}

struct Snapshot {
    workspace: i64,
    user: i64,
    object: i64,
    version: i64,
    language: String,
    settings: Settings,
    title: String,
    url: String,
    profile: String,
    revision: String,
}

fn changed() -> AppError {
    AppError::conflict("Translation settings or article changed. Reload the article.")
}

impl Snapshot {
    async fn load(
        state: &AppState,
        ctx: &RequestContext,
        uid: &str,
        language: &str,
    ) -> AppResult<Self> {
        if !matches!(language, "en" | "zh-CN") {
            return Err(AppError::bad_request("Unsupported translation language."));
        }
        let workspace = ctx.workspace_id;
        let user = ctx.user_id;
        let article = sqlx::query_as::<_, Article>(
            "SELECT li.object_id, li.content_version, li.title, li.original_url, li.normalized_url, li.canonical_url
             FROM library_items li JOIN objects o ON o.id=li.object_id AND o.workspace_id=li.workspace_id
             WHERE li.workspace_id=? AND o.uid=?",
        )
        .bind(workspace)
        .bind(uid)
        .fetch_optional(state.pool())
        .await?
             .ok_or_else(||AppError::not_found("Library item"))?;
        let mut settings = translation_settings::load(state.pool(), workspace, user)
            .await?
            .ok_or_else(|| {
                AppError::validation("Configure a translation model in Settings first.")
            })?;
        translation_settings::apply_service_limit(state.pool(), &mut settings).await?;
        let title = shortened(&article.title);
        let url = article_url(&[
            article.canonical_url.as_deref().unwrap_or_default(),
            &article.normalized_url,
            &article.original_url,
        ]);
        let profile = digest((
            &settings.base_url,
            &settings.model,
            DEFAULT_PROMPT_TEMPLATE,
            DEFAULT_TEMPERATURE,
            DEFAULT_TOP_P,
            DEFAULT_TOP_K,
            DEFAULT_REPEAT_PENALTY,
            settings.max_input_characters,
            settings.max_output_tokens,
        ));
        let revision = digest((
            "segments-v1",
            workspace,
            user,
            article.object_id,
            article.content_version,
            language,
            &profile,
            &title,
            &url,
        ));
        Ok(Self {
            workspace,
            user,
            object: article.object_id,
            version: article.content_version,
            language: language.into(),
            settings,
            title,
            url,
            profile,
            revision,
        })
    }

    async fn prepared(&self, state: &AppState, uid: &str) -> AppResult<Arc<Prepared>> {
        let service = state.translations();
        if let Some(article) = service.lookup(self.workspace, uid, self.version as u32) {
            return Ok(article);
        }
        let content = library::get_content(state.pool(), self.workspace, uid).await?;
        if i64::from(content.content_version) != self.version {
            return Err(changed());
        }
        Ok(service.prepare(self.workspace, uid, &content))
    }

    fn key(&self, segment: &Segment) -> Key {
        let section = shortened(&segment.section);
        let context = digest((&self.title, &self.url, &section));
        let source = digest((&segment.text, &segment.codes));
        let id = digest((
            self.workspace,
            self.user,
            self.object,
            &source,
            &self.language,
            &self.profile,
            &context,
        ));
        Key {
            source,
            context,
            id,
            section,
        }
    }

    async fn resolve(
        &self,
        state: &AppState,
        ctx: &RequestContext,
        uid: &str,
        segment: &Segment,
        key: &Key,
    ) -> AppResult<(String, bool)> {
        let cached: Option<String> = sqlx::query_scalar(
            "SELECT translation FROM article_translations
             WHERE workspace_id=? AND user_id=? AND object_id=? AND source_hash=?
             AND target_language=? AND profile_hash=? AND context_hash=?",
        )
        .bind(self.workspace)
        .bind(self.user)
        .bind(self.object)
        .bind(&key.source)
        .bind(&self.language)
        .bind(&self.profile)
        .bind(&key.context)
        .fetch_optional(state.pool())
        .await?;
        if let Some(text) = cached {
            return Ok((text, true));
        }
        let text = state
            .translations()
            .client
            .translate(
                &self.settings,
                &self.language,
                &self.title,
                &self.url,
                &key.section,
                &segment.text,
            )
            .await?;
        let current = Snapshot::load(state, ctx, uid, &self.language).await?;
        if current.revision != self.revision {
            return Err(changed());
        }
        sqlx::query(
            "INSERT INTO article_translations
             (workspace_id,user_id,object_id,source_hash,target_language,profile_hash,context_hash,translation,created_at)
             VALUES (?,?,?,?,?,?,?,?,?)
             ON CONFLICT(workspace_id,user_id,object_id,source_hash,target_language,profile_hash,context_hash)
             DO UPDATE SET translation=excluded.translation,created_at=excluded.created_at",
        )
             .bind(self.workspace).bind(self.user).bind(self.object).bind(&key.source).bind(&self.language)
             .bind(&self.profile).bind(&key.context).bind(&text).bind(timestamp_millis(state.clock()))
             .execute(state.pool()).await?;
        Ok((text, false))
    }
}

struct Key {
    source: String,
    context: String,
    id: String,
    section: String,
}

#[derive(Deserialize)]
struct Language {
    language: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    content_version: i64,
    revision: String,
    language: String,
    max_concurrency: i64,
    segments: Vec<Entry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    index: usize,
    kind: String,
    cache_key: String,
    translation: Option<String>,
}

async fn manifest(
    State(state): State<AppState>,
    ctx: RequestContext,
    Path(uid): Path<String>,
    Query(query): Query<Language>,
) -> AppResult<Json<Manifest>> {
    let s = Snapshot::load(&state, &ctx, &uid, &query.language).await?;
    let article = s.prepared(&state, &uid).await?;
    let rows = sqlx::query_as::<_, (String, String, String)>(
        "SELECT source_hash,context_hash,translation FROM article_translations
         WHERE workspace_id=? AND user_id=? AND object_id=? AND target_language=? AND profile_hash=?",
    )
        .bind(s.workspace).bind(s.user).bind(s.object).bind(&s.language).bind(&s.profile)
        .fetch_all(state.pool()).await?;
    let cached: HashMap<_, _> = rows
        .into_iter()
        .map(|(source, context, text)| ((source, context), text))
        .collect();
    let segments = article
        .segments
        .iter()
        .enumerate()
        .map(|(index, seg)| {
            let key = s.key(seg);
            Entry {
                id: seg.id.clone(),
                index,
                kind: seg.kind.to_string(),
                cache_key: key.id,
                translation: cached.get(&(key.source, key.context)).cloned(),
            }
        })
        .collect();
    tracing::debug!(
        segments = article.segments.len(),
        stored = cached.len(),
        "loaded translation cache"
    );
    Ok(Json(Manifest {
        content_version: s.version,
        revision: s.revision,
        language: s.language,
        max_concurrency: s.settings.max_concurrency,
        segments,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    content_version: i64,
    revision: String,
    segment_id: String,
    language: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Output {
    content_version: i64,
    revision: String,
    segment_id: String,
    language: String,
    cache_key: String,
    translation: String,
    cached: bool,
}

async fn translate(
    State(state): State<AppState>,
    ctx: RequestContext,
    Path(uid): Path<String>,
    ApiJson(input): ApiJson<Input>,
) -> AppResult<Json<Output>> {
    let s = Snapshot::load(&state, &ctx, &uid, &input.language).await?;
    if s.version != input.content_version || s.revision != input.revision {
        return Err(changed());
    }
    let article = s.prepared(&state, &uid).await?;
    let segment = article
        .segments
        .iter()
        .find(|seg| seg.id == input.segment_id)
        .ok_or_else(changed)?;
    let key = s.key(segment);
    let flight = state.translations().flight(&key.id);
    let result = flight
        .get_or_init(|| s.resolve(&state, &ctx, &uid, segment, &key))
        .await;
    let (translation, cached) = match result {
        Ok(value) => value.clone(),
        Err(AppError::Client {
            status,
            code,
            message,
        }) => return Err(AppError::client(*status, code, message.clone())),
        Err(err) => return Err(AppError::Internal(err.to_string())),
    };
    tracing::debug!(cached, "translated segment");
    Ok(Json(Output {
        content_version: s.version,
        revision: s.revision,
        segment_id: input.segment_id,
        language: s.language,
        cache_key: key.id,
        translation,
        cached,
    }))
}
