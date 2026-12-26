use std::{
    collections::HashMap,
    future::Future,
    pin::Pin,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::http::StatusCode;
use reqwest::header::{ACCEPT, CONTENT_TYPE, RETRY_AFTER};
use tokio::{
    sync::{Mutex as AsyncMutex, OwnedSemaphorePermit, Semaphore},
    time::Instant,
};

use super::{
    DEFAULT_PROMPT_TEMPLATE, Settings,
    segments::{split, valid_placeholders},
};
use crate::error::{AppError, AppResult};

const FAILURE_THRESHOLD: u32 = 3;
const MAX_TOTAL_CALLS: usize = 64;
const MAX_TOTAL_DURATION: Duration = Duration::from_secs(300);
const MAX_RECURSION_DEPTH: usize = 6;
const MIN_SPLIT_CHARACTERS: usize = 32;
const MAX_TRANSIENT_RETRIES: usize = 2;
const MAX_EMPTY_RETRIES: usize = 1;
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
const MAX_MODELS_RESPONSE_BYTES: usize = 512 * 1024;
const MAX_MODELS: usize = 500;
const MODELS_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const DEFAULT_PAUSE_COOLDOWN: Duration = Duration::from_secs(30);
const DEFAULT_RATE_LIMIT_COOLDOWN: Duration = Duration::from_secs(10);
const DEFAULT_RETRY_BASE_DELAY: Duration = Duration::from_millis(250);
const MAX_RETRY_AFTER_SECONDS: u64 = 3600;
const CHUNK_CHARACTERS: usize = 600;

pub(crate) struct Client {
    http: Option<reqwest::Client>,
    services: Mutex<HashMap<String, Arc<ServiceState>>>,
    paused_profiles: Mutex<HashMap<String, Instant>>,
    pause_cooldown: Duration,
    rate_limit_cooldown: Duration,
    retry_base_delay: Duration,
}

impl Default for Client {
    fn default() -> Self {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .ok();
        Self {
            http,
            services: Mutex::new(HashMap::new()),
            paused_profiles: Mutex::new(HashMap::new()),
            pause_cooldown: DEFAULT_PAUSE_COOLDOWN,
            rate_limit_cooldown: DEFAULT_RATE_LIMIT_COOLDOWN,
            retry_base_delay: DEFAULT_RETRY_BASE_DELAY,
        }
    }
}

impl Client {
    pub(crate) async fn translate(
        &self,
        settings: &Settings,
        language: &str,
        title: &str,
        url: &str,
        section: &str,
        text: &str,
    ) -> AppResult<String> {
        let parts = validated_template(DEFAULT_PROMPT_TEMPLATE)?;
        let target_language = target_language_name(language)?;
        let base_url = normalize_base_url(&settings.base_url)?;
        let max_concurrency = positive_usize(settings.max_concurrency, "Max concurrency")?;
        let timeout_seconds = positive_i64(settings.timeout_seconds, "Request timeout")?;
        let timeout = Duration::from_secs(timeout_seconds as u64);
        let profile_key = profile_key(settings, &base_url);
        if self.is_profile_paused(&profile_key) {
            return Err(paused_error(PauseReason::Profile));
        }
        let http = self.http.as_ref().ok_or_else(|| {
            translation_failed("Unable to initialize the translation connection.")
        })?;
        let service = self.service(&base_url, max_concurrency);
        let context = TranslationContext {
            http,
            settings,
            parts: &parts,
            target_language,
            language,
            base_url: &base_url,
            title,
            url,
            section,
            timeout,
            max_concurrency,
            profile_key: &profile_key,
            calls: AtomicUsize::new(0),
            deadline: Instant::now() + MAX_TOTAL_DURATION,
        };

        let started = Instant::now();
        let mut translated = Vec::new();
        let chunks = split(text, CHUNK_CHARACTERS);
        if chunks.len() > MAX_TOTAL_CALLS {
            return Err(translation_failed(
                "The translation exceeded the maximum number of model calls.",
            ));
        }
        for chunk in chunks {
            if chunk.trim().is_empty() {
                continue;
            }
            translated.push(
                self.translate_chunk(&service, &context, chunk, 0, CHUNK_CHARACTERS)
                    .await?,
            );
        }
        if translated.is_empty() {
            return Err(translation_failed("The text to translate is empty."));
        }
        let output = join_translation(language, &translated);
        if !valid_placeholders(text, &output) {
            return Err(translation_failed(
                "The translation did not preserve inline code placeholders.",
            ));
        }
        tracing::debug!(
            elapsed_ms = started.elapsed().as_millis(),
            calls = context.calls.load(Ordering::Relaxed),
            chunks = translated.len(),
            "translation completed"
        );
        Ok(output)
    }

    pub(crate) async fn list_models(
        &self,
        base_url: &str,
        api_key: &str,
    ) -> AppResult<Vec<String>> {
        let base_url = normalize_base_url(base_url)?;
        let http = self.http.as_ref().ok_or_else(|| {
            translation_failed("Unable to initialize the translation connection.")
        })?;
        let mut request = http
            .get(format!("{base_url}/models"))
            .header(ACCEPT, "application/json")
            .timeout(MODELS_TIMEOUT);
        let api_key = api_key.trim();
        if !api_key.is_empty() {
            request = request.bearer_auth(api_key);
        }
        let response = request.send().await.map_err(|_| {
            AppError::client(
                StatusCode::BAD_GATEWAY,
                "translation_models_failed",
                "Unable to reach the translation service.",
            )
        })?;
        let status = response.status();
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
            return Err(AppError::client(
                StatusCode::BAD_GATEWAY,
                "translation_models_failed",
                "The translation service rejected the API key.",
            ));
        }
        if !status.is_success() {
            return Err(AppError::client(
                StatusCode::BAD_GATEWAY,
                "translation_models_failed",
                "Unable to load models from the translation service.",
            ));
        }
        let body = read_limited_body(response, MAX_MODELS_RESPONSE_BYTES)
            .await
            .map_err(|_| {
                AppError::client(
                    StatusCode::BAD_GATEWAY,
                    "translation_models_failed",
                    "Unable to load models from the translation service.",
                )
            })?;
        let value: serde_json::Value = serde_json::from_slice(&body).map_err(|_| {
            AppError::client(
                StatusCode::BAD_GATEWAY,
                "translation_models_failed",
                "The translation provider returned an invalid model list.",
            )
        })?;
        let Some(data) = value.get("data").and_then(serde_json::Value::as_array) else {
            return Err(AppError::client(
                StatusCode::BAD_GATEWAY,
                "translation_models_failed",
                "The translation provider returned an invalid model list.",
            ));
        };
        let mut seen = std::collections::HashSet::new();
        let mut models = Vec::new();
        for item in data {
            let Some(id) = item.get("id").and_then(serde_json::Value::as_str) else {
                continue;
            };
            let id = id.trim();
            if id.is_empty()
                || id.len() > 200
                || id.chars().any(char::is_control)
                || !seen.insert(id.to_owned())
            {
                continue;
            }
            models.push(id.to_owned());
            if models.len() == MAX_MODELS {
                break;
            }
        }
        Ok(models)
    }

    fn service(&self, base_url: &str, limit: usize) -> Arc<ServiceState> {
        let mut services = lock(&self.services);
        if services.len() >= 64 {
            services.retain(|_, state| Arc::strong_count(state) > 1 || state.is_paused());
        }
        services
            .entry(base_url.to_owned())
            .or_insert_with(|| Arc::new(ServiceState::new(limit)))
            .clone()
    }

    fn is_profile_paused(&self, profile_key: &str) -> bool {
        lock(&self.paused_profiles)
            .get(profile_key)
            .is_some_and(|until| *until > Instant::now())
    }

    fn pause_profile(&self, profile_key: &str) {
        let mut profiles = lock(&self.paused_profiles);
        profiles.retain(|_, until| *until > Instant::now());
        profiles.insert(profile_key.to_owned(), Instant::now() + self.pause_cooldown);
    }

    fn translate_chunk<'a>(
        &'a self,
        service: &'a ServiceState,
        context: &'a TranslationContext<'a>,
        text: String,
        depth: usize,
        current_limit: usize,
    ) -> Pin<Box<dyn Future<Output = AppResult<String>> + Send + 'a>> {
        Box::pin(async move {
            let mut transient_retries = 0usize;
            let mut empty_retries = 0usize;
            loop {
                match self.call_model(service, context, &text).await {
                    Ok(ModelReply::Complete(content)) => {
                        if !valid_placeholders(&text, &content) {
                            return Err(translation_failed(
                                "The translation did not preserve inline code placeholders.",
                            ));
                        }
                        return Ok(content);
                    }
                    Ok(ModelReply::Truncated) | Err(CallError::ContextOverflow) => {
                        return self
                            .split_and_translate(service, context, text, depth, current_limit)
                            .await;
                    }
                    Err(CallError::EmptyContent) => {
                        if empty_retries >= MAX_EMPTY_RETRIES {
                            return Err(translation_failed(
                                "The translation model returned no text.",
                            ));
                        }
                        empty_retries += 1;
                    }
                    Err(CallError::Transient) => {
                        if transient_retries >= MAX_TRANSIENT_RETRIES {
                            return Err(translation_failed("The translation service failed."));
                        }
                        transient_retries += 1;
                        let multiplier = 1u32 << (transient_retries - 1);
                        let delay = self.retry_base_delay * multiplier;
                        if Instant::now() + delay >= context.deadline {
                            return Err(translation_failed(
                                "The translation request exceeded its time limit.",
                            ));
                        }
                        tokio::time::sleep(delay).await;
                    }
                    Err(CallError::Paused(reason)) => return Err(paused_error(reason)),
                    Err(CallError::Segment(message)) => {
                        return Err(translation_failed(message));
                    }
                }
            }
        })
    }

    fn split_and_translate<'a>(
        &'a self,
        service: &'a ServiceState,
        context: &'a TranslationContext<'a>,
        text: String,
        depth: usize,
        current_limit: usize,
    ) -> Pin<Box<dyn Future<Output = AppResult<String>> + Send + 'a>> {
        Box::pin(async move {
            if depth >= MAX_RECURSION_DEPTH {
                return Err(translation_failed(
                    "The translation was truncated and could not be split further.",
                ));
            }
            let characters = text.chars().count();
            if characters <= MIN_SPLIT_CHARACTERS {
                return Err(translation_failed(
                    "The translation was truncated and too short to split.",
                ));
            }
            let child_limit = current_limit
                .saturating_sub(1)
                .min((characters / 2).max(1))
                .max(MIN_SPLIT_CHARACTERS);
            if child_limit >= characters {
                return Err(translation_failed(
                    "The translation was truncated and could not be split further.",
                ));
            }
            let children = split(&text, child_limit);
            if children.len() <= 1 || children.iter().any(|child| child == &text) {
                return Err(translation_failed(
                    "The translation was truncated and could not be split further.",
                ));
            }
            let mut translated = Vec::with_capacity(children.len());
            for child in children {
                if child.trim().is_empty() {
                    continue;
                }
                translated.push(
                    self.translate_chunk(service, context, child, depth + 1, child_limit)
                        .await?,
                );
            }
            if translated.is_empty() {
                return Err(translation_failed(
                    "The translation did not produce any text.",
                ));
            }
            Ok(join_translation(context.language, &translated))
        })
    }

    async fn call_model(
        &self,
        service: &ServiceState,
        context: &TranslationContext<'_>,
        source: &str,
    ) -> Result<ModelReply, CallError> {
        if self.is_profile_paused(context.profile_key) {
            return Err(CallError::Paused(PauseReason::Profile));
        }
        if Instant::now() >= context.deadline {
            return Err(CallError::Segment(
                "The translation request exceeded its time limit.",
            ));
        }
        let prompt = render_template(
            context.parts,
            context.target_language,
            context.title,
            context.url,
            context.section,
            source,
        );
        let payload = request_payload(context, prompt);
        let mut gate = service
            .enter()
            .ok_or(CallError::Paused(PauseReason::Service))?;
        let queued = service
            .queue
            .try_acquire()
            .map_err(|_| CallError::Paused(PauseReason::Service))?;
        let started = Instant::now();
        let permit =
            tokio::time::timeout_at(context.deadline, service.acquire(context.max_concurrency))
                .await
                .map_err(|_| {
                    CallError::Segment("The translation request exceeded its time limit.")
                })?
                .map_err(|_| {
                    CallError::Segment("The translation service limiter is unavailable.")
                })?;
        drop(queued);
        tracing::debug!(
            wait_ms = started.elapsed().as_millis(),
            "acquired translation permit"
        );
        if self.is_profile_paused(context.profile_key) {
            return Err(CallError::Paused(PauseReason::Profile));
        }
        if !gate.probe && service.is_paused() {
            return Err(CallError::Paused(PauseReason::Service));
        }
        if context
            .calls
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |calls| {
                (calls < MAX_TOTAL_CALLS).then_some(calls + 1)
            })
            .is_err()
        {
            return Err(CallError::Segment(
                "The translation exceeded the maximum number of model calls.",
            ));
        }
        let remaining = context.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(CallError::Segment(
                "The translation request exceeded its time limit.",
            ));
        }

        let mut request = context
            .http
            .post(format!("{}/chat/completions", context.base_url))
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json")
            .timeout(context.timeout.min(remaining))
            .body(payload.to_string());
        let api_key = context.settings.api_key.trim();
        if !api_key.is_empty() {
            request = request.bearer_auth(api_key);
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(_) => {
                drop(permit);
                let paused = service.record_transient_failure(&mut gate, self.pause_cooldown);
                return Err(if paused {
                    CallError::Paused(PauseReason::Service)
                } else {
                    CallError::Transient
                });
            }
        };

        let status = response.status();
        if status == StatusCode::TOO_MANY_REQUESTS {
            let delay = parse_retry_after(response.headers().get(RETRY_AFTER))
                .unwrap_or(self.rate_limit_cooldown);
            drop(response);
            drop(permit);
            service.record_rate_limit(&mut gate, delay);
            return Err(CallError::Paused(PauseReason::Service));
        }
        if matches!(status.as_u16(), 400 | 401 | 403 | 404 | 405 | 413 | 422)
            || status.is_redirection()
        {
            let body = if matches!(status.as_u16(), 400 | 413 | 422) {
                read_limited_body(response, MAX_ERROR_BODY_BYTES)
                    .await
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            drop(permit);
            if status == StatusCode::PAYLOAD_TOO_LARGE || is_context_overflow(&body) {
                service.record_response(&mut gate, self.pause_cooldown, true);
                return Err(CallError::ContextOverflow);
            }
            self.pause_profile(context.profile_key);
            service.record_response(&mut gate, self.pause_cooldown, true);
            return Err(CallError::Paused(PauseReason::Profile));
        }
        if status == StatusCode::REQUEST_TIMEOUT || status.is_server_error() {
            drop(permit);
            let paused = service.record_transient_failure(&mut gate, self.pause_cooldown);
            return Err(if paused {
                CallError::Paused(PauseReason::Service)
            } else {
                CallError::Transient
            });
        }
        if !status.is_success() {
            drop(permit);
            service.record_response(&mut gate, self.pause_cooldown, true);
            return Err(CallError::Segment(
                "The translation provider rejected the request.",
            ));
        }

        let body = match read_limited_body(response, MAX_RESPONSE_BYTES).await {
            Ok(body) => body,
            Err(BodyReadFailure::TooLarge) => {
                drop(permit);
                return Err(self.response_failed(
                    service,
                    &mut gate,
                    "The translation response exceeded the size limit.",
                ));
            }
            Err(BodyReadFailure::Transport) => {
                drop(permit);
                let paused = service.record_transient_failure(&mut gate, self.pause_cooldown);
                return Err(if paused {
                    CallError::Paused(PauseReason::Service)
                } else {
                    CallError::Transient
                });
            }
        };
        drop(permit);

        match parse_completion(&body) {
            ParsedResponse::Complete(content) => {
                service.record_response(&mut gate, self.pause_cooldown, true);
                Ok(ModelReply::Complete(content))
            }
            ParsedResponse::Truncated => {
                service.record_response(&mut gate, self.pause_cooldown, true);
                Ok(ModelReply::Truncated)
            }
            ParsedResponse::Empty => {
                if service.record_response(&mut gate, self.pause_cooldown, false) {
                    Err(CallError::Paused(PauseReason::Service))
                } else {
                    Err(CallError::EmptyContent)
                }
            }
            ParsedResponse::ContextOverflow => {
                service.record_response(&mut gate, self.pause_cooldown, true);
                Err(CallError::ContextOverflow)
            }
            ParsedResponse::Invalid(message) => {
                if service.record_response(&mut gate, self.pause_cooldown, false) {
                    Err(CallError::Paused(PauseReason::Service))
                } else {
                    Err(CallError::Segment(message))
                }
            }
        }
    }

    fn response_failed(
        &self,
        service: &ServiceState,
        gate: &mut ServiceGate<'_>,
        message: &'static str,
    ) -> CallError {
        if service.record_response(gate, self.pause_cooldown, false) {
            CallError::Paused(PauseReason::Service)
        } else {
            CallError::Segment(message)
        }
    }
}

struct ServiceState {
    semaphore: Arc<Semaphore>,
    limit: AsyncMutex<usize>,
    queue: Semaphore,
    health: Mutex<Health>,
}

#[derive(Default)]
struct Health {
    consecutive_failures: u32,
    paused_until: Option<Instant>,
    probe_in_flight: bool,
}

impl ServiceState {
    fn new(limit: usize) -> Self {
        Self {
            semaphore: Arc::new(Semaphore::new(limit)),
            limit: AsyncMutex::new(limit),
            queue: Semaphore::new(64),
            health: Mutex::new(Health::default()),
        }
    }

    async fn acquire(&self, requested: usize) -> AppResult<OwnedSemaphorePermit> {
        let requested = requested.clamp(1, Semaphore::MAX_PERMITS);
        let mut limit = self.limit.lock().await;
        if requested < *limit {
            self.semaphore
                .clone()
                .acquire_many_owned((*limit - requested) as u32)
                .await
                .map_err(|_| translation_failed("The translation limiter is unavailable."))?
                .forget();
        } else if requested > *limit {
            self.semaphore.add_permits(requested - *limit);
        }
        *limit = requested;
        drop(limit);
        self.semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| translation_failed("The translation service limiter is unavailable."))
    }

    fn enter(&self) -> Option<ServiceGate<'_>> {
        let mut health = lock(&self.health);
        if health.probe_in_flight {
            return None;
        }
        if let Some(until) = health.paused_until {
            if Instant::now() < until {
                return None;
            }
            health.probe_in_flight = true;
            return Some(ServiceGate {
                service: self,
                probe: true,
            });
        }
        Some(ServiceGate {
            service: self,
            probe: false,
        })
    }

    fn is_paused(&self) -> bool {
        let health = lock(&self.health);
        health.probe_in_flight
            || health
                .paused_until
                .is_some_and(|until| Instant::now() < until)
    }

    fn record_transient_failure(&self, gate: &mut ServiceGate<'_>, cooldown: Duration) -> bool {
        let mut health = lock(&self.health);
        health.consecutive_failures = health.consecutive_failures.saturating_add(1);
        let paused = gate.probe || health.consecutive_failures >= FAILURE_THRESHOLD;
        if paused {
            health.paused_until = Some(Instant::now() + cooldown);
        }
        if gate.probe {
            health.probe_in_flight = false;
            gate.probe = false;
        }
        paused
    }

    fn record_rate_limit(&self, gate: &mut ServiceGate<'_>, delay: Duration) {
        let mut health = lock(&self.health);
        health.consecutive_failures = 0;
        health.paused_until = Some(Instant::now() + delay);
        if gate.probe {
            health.probe_in_flight = false;
            gate.probe = false;
        }
    }

    fn record_response(
        &self,
        gate: &mut ServiceGate<'_>,
        cooldown: Duration,
        healthy: bool,
    ) -> bool {
        let mut health = lock(&self.health);
        health.consecutive_failures = 0;
        if !gate.probe {
            return false;
        }
        health.probe_in_flight = false;
        gate.probe = false;
        if healthy {
            health.paused_until = None;
            false
        } else {
            health.paused_until = Some(Instant::now() + cooldown);
            true
        }
    }
}

struct ServiceGate<'a> {
    service: &'a ServiceState,
    probe: bool,
}

impl Drop for ServiceGate<'_> {
    fn drop(&mut self) {
        if self.probe {
            let mut health = lock(&self.service.health);
            health.probe_in_flight = false;
            self.probe = false;
        }
    }
}

struct TranslationContext<'a> {
    http: &'a reqwest::Client,
    settings: &'a Settings,
    parts: &'a [TemplatePart],
    target_language: &'static str,
    language: &'a str,
    base_url: &'a str,
    title: &'a str,
    url: &'a str,
    section: &'a str,
    timeout: Duration,
    max_concurrency: usize,
    profile_key: &'a str,
    calls: AtomicUsize,
    deadline: Instant,
}

enum ModelReply {
    Complete(String),
    Truncated,
}

enum CallError {
    EmptyContent,
    ContextOverflow,
    Transient,
    Paused(PauseReason),
    Segment(&'static str),
}

#[derive(Clone, Copy)]
enum PauseReason {
    Profile,
    Service,
}

enum BodyReadFailure {
    TooLarge,
    Transport,
}

enum ParsedResponse {
    Complete(String),
    Truncated,
    Empty,
    ContextOverflow,
    Invalid(&'static str),
}

#[derive(Clone, Copy)]
enum TemplateVariable {
    TargetLanguage,
    Text,
    ArticleTitle,
    ArticleUrl,
    SectionTitle,
}

enum TemplatePart {
    Literal(String),
    Variable(TemplateVariable),
}

fn validated_template(template: &str) -> AppResult<Vec<TemplatePart>> {
    if template.len() > 16_384 || template.matches("{{").count() > 32 {
        return Err(AppError::validation(
            "The translation prompt is too long or contains too many variables.",
        ));
    }
    let parts = compile_template(template)?;
    let mut has_target_language = false;
    let mut text_count = 0usize;
    for part in &parts {
        if let TemplatePart::Variable(variable) = part {
            match variable {
                TemplateVariable::TargetLanguage => has_target_language = true,
                TemplateVariable::Text => text_count += 1,
                _ => {}
            }
        }
    }
    if !has_target_language || text_count == 0 {
        return Err(AppError::validation(
            "Translation prompt must include {{target_language}} and {{text}}.",
        ));
    }
    if text_count > 1 {
        return Err(AppError::validation(
            "{{text}} may appear only once in the translation prompt.",
        ));
    }
    Ok(parts)
}

fn compile_template(template: &str) -> AppResult<Vec<TemplatePart>> {
    let mut parts = Vec::new();
    let mut cursor = 0;
    while cursor < template.len() {
        let Some(relative_open) = template[cursor..].find("{{") else {
            let rest = &template[cursor..];
            if rest.contains("}}") {
                return Err(AppError::validation(
                    "Translation prompt contains an invalid variable delimiter.",
                ));
            }
            if !rest.is_empty() {
                parts.push(TemplatePart::Literal(rest.to_owned()));
            }
            break;
        };
        let open = cursor + relative_open;
        let literal = &template[cursor..open];
        if literal.contains("}}") {
            return Err(AppError::validation(
                "Translation prompt contains an invalid variable delimiter.",
            ));
        }
        if !literal.is_empty() {
            parts.push(TemplatePart::Literal(literal.to_owned()));
        }
        let name_start = open + 2;
        let Some(relative_close) = template[name_start..].find("}}") else {
            return Err(AppError::validation(
                "Translation prompt contains an unclosed variable.",
            ));
        };
        let close = name_start + relative_close;
        let variable = match &template[name_start..close] {
            "target_language" => TemplateVariable::TargetLanguage,
            "text" => TemplateVariable::Text,
            "article_title" => TemplateVariable::ArticleTitle,
            "article_url" => TemplateVariable::ArticleUrl,
            "section_title" => TemplateVariable::SectionTitle,
            _ => {
                return Err(AppError::validation(
                    "Translation prompt contains an unknown variable.",
                ));
            }
        };
        parts.push(TemplatePart::Variable(variable));
        cursor = close + 2;
    }
    Ok(parts)
}

fn render_template(
    parts: &[TemplatePart],
    target_language: &str,
    title: &str,
    url: &str,
    section: &str,
    text: &str,
) -> String {
    let mut output = String::new();
    for part in parts {
        match part {
            TemplatePart::Literal(value) => output.push_str(value),
            TemplatePart::Variable(variable) => output.push_str(match variable {
                TemplateVariable::TargetLanguage => target_language,
                TemplateVariable::Text => text,
                TemplateVariable::ArticleTitle => title,
                TemplateVariable::ArticleUrl => url,
                TemplateVariable::SectionTitle => section,
            }),
        }
    }
    output
}

fn request_payload(context: &TranslationContext<'_>, prompt: String) -> serde_json::Value {
    serde_json::json!({
        "model": context.settings.model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": false,
    })
}

fn target_language_name(language: &str) -> AppResult<&'static str> {
    match language {
        "zh-CN" => Ok("Simplified Chinese"),
        "en" => Ok("English"),
        _ => Err(AppError::validation("Unsupported translation language.")),
    }
}

fn normalize_base_url(base_url: &str) -> AppResult<String> {
    let base_url = base_url.trim();
    let url = url::Url::parse(base_url)
        .map_err(|_| AppError::validation("Enter a valid HTTP or HTTPS base URL."))?;
    if !matches!(url.scheme(), "http" | "https")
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
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

fn profile_key(settings: &Settings, base_url: &str) -> String {
    let bytes = serde_json::to_vec(&(base_url, settings, &settings.api_key))
        .expect("valid translation settings");
    crate::hash::sha256_hex(&bytes)
}

fn join_translation(language: &str, parts: &[String]) -> String {
    let mut output = String::new();
    for part in parts {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        if !output.is_empty() && language != "zh-CN" {
            output.push(' ');
        }
        output.push_str(part);
    }
    output
}

fn parse_completion(body: &[u8]) -> ParsedResponse {
    let value: serde_json::Value = match serde_json::from_slice(body) {
        Ok(value) => value,
        Err(_) => {
            return ParsedResponse::Invalid("The translation provider returned invalid JSON.");
        }
    };
    if value.get("error").is_some() {
        return if is_context_overflow(body) {
            ParsedResponse::ContextOverflow
        } else {
            ParsedResponse::Invalid("The translation provider reported an error.")
        };
    }
    let Some(choice) = value.pointer("/choices/0") else {
        return ParsedResponse::Invalid("The translation response did not contain any choices.");
    };
    let finish_reason = choice.get("finish_reason").and_then(|value| value.as_str());
    if finish_reason.is_some_and(|reason| reason.eq_ignore_ascii_case("length")) {
        return ParsedResponse::Truncated;
    }
    let content = match choice.pointer("/message/content") {
        Some(serde_json::Value::String(content)) => content,
        Some(serde_json::Value::Null) => return ParsedResponse::Empty,
        None => {
            return ParsedResponse::Invalid(
                "The translation response did not contain message content.",
            );
        }
        Some(_) => {
            return ParsedResponse::Invalid(
                "The translation response contained invalid message content.",
            );
        }
    };
    if content.trim().is_empty() {
        return ParsedResponse::Empty;
    }
    let Some(finish_reason) = finish_reason else {
        return ParsedResponse::Invalid("The translation response was incomplete.");
    };
    if !matches!(
        finish_reason.to_ascii_lowercase().as_str(),
        "stop" | "eos" | "end_turn"
    ) {
        return ParsedResponse::Invalid("The translation response did not finish normally.");
    }
    ParsedResponse::Complete(content.trim().to_owned())
}

async fn read_limited_body(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>, BodyReadFailure> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(BodyReadFailure::TooLarge);
    }
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len().saturating_add(chunk.len()) > limit {
                    return Err(BodyReadFailure::TooLarge);
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(body),
            Err(_) => return Err(BodyReadFailure::Transport),
        }
    }
}

fn is_context_overflow(body: &[u8]) -> bool {
    let text = String::from_utf8_lossy(body).to_ascii_lowercase();
    [
        "context length",
        "context size",
        "context window",
        "maximum context",
        "max context",
        "too many tokens",
        "token limit",
        "context_length_exceeded",
        "prompt is too long",
        "input is too long",
        "request is too large",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

fn parse_retry_after(value: Option<&reqwest::header::HeaderValue>) -> Option<Duration> {
    let value = value?.to_str().ok()?.trim();
    if let Ok(seconds) = value.parse::<u64>() {
        return Some(Duration::from_secs(seconds.min(MAX_RETRY_AFTER_SECONDS)));
    }
    let date = chrono::DateTime::parse_from_rfc2822(value).ok()?;
    let wait = date
        .with_timezone(&chrono::Utc)
        .signed_duration_since(chrono::Utc::now());
    let wait = wait.to_std().unwrap_or(Duration::ZERO);
    Some(wait.min(Duration::from_secs(MAX_RETRY_AFTER_SECONDS)))
}

fn positive_i64(value: i64, field: &str) -> AppResult<i64> {
    if value > 0 {
        Ok(value)
    } else {
        Err(AppError::validation(format!(
            "{field} must be a positive integer."
        )))
    }
}

fn positive_usize(value: i64, field: &str) -> AppResult<usize> {
    usize::try_from(positive_i64(value, field)?)
        .map_err(|_| AppError::validation(format!("{field} is too large.")))
}

fn translation_failed(message: &'static str) -> AppError {
    AppError::client(StatusCode::BAD_GATEWAY, "translation_failed", message)
}

fn paused_error(reason: PauseReason) -> AppError {
    let message = match reason {
        PauseReason::Profile => {
            "The translation model rejected its configuration. Check Settings and try again."
        }
        PauseReason::Service => "The translation service is temporarily paused. Try again shortly.",
    };
    AppError::client(
        StatusCode::SERVICE_UNAVAILABLE,
        "translation_paused",
        message,
    )
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use axum::{
        Json, Router,
        http::{HeaderMap, StatusCode},
        routing::post,
    };
    use serde_json::{Value, json};

    use super::*;

    const TEMPLATE: &str = DEFAULT_PROMPT_TEMPLATE;

    fn settings(base_url: String) -> Settings {
        Settings {
            base_url,
            model: "local".into(),
            api_key: String::new(),
            max_concurrency: 1,
            timeout_seconds: 2,
        }
    }

    fn test_client() -> Client {
        Client {
            pause_cooldown: Duration::from_millis(30),
            rate_limit_cooldown: Duration::from_millis(30),
            retry_base_delay: Duration::from_millis(1),
            ..Client::default()
        }
    }

    fn completion(content: &str) -> String {
        json!({
            "choices": [{
                "message": {"content": content},
                "finish_reason": "stop"
            }]
        })
        .to_string()
    }

    async fn serve(app: Router) -> (String, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (format!("http://{address}/v1"), server)
    }

    #[test]
    fn validates_and_renders_template_once() {
        assert!(validated_template(TEMPLATE).is_ok());
        for invalid in [
            "Translate {{target_language}}",
            "{{text}} {{text}} {{target_language}}",
            "{{target_language}} {{unknown}} {{text}}",
            "{{target_language}} {{text",
            "{{target_language}} {{text}} }}",
        ] {
            assert!(matches!(
                validated_template(invalid),
                Err(AppError::Client {
                    status: StatusCode::UNPROCESSABLE_ENTITY,
                    ..
                })
            ));
        }
        let parts = validated_template(TEMPLATE).unwrap();
        let rendered = render_template(
            &parts,
            "Simplified Chinese",
            "{{text}}",
            "https://example.org/{{target_language}}",
            "{{section_title}}",
            "{{target_language}}",
        );
        assert!(rendered.contains("Translate the following text into Simplified Chinese"));
        assert!(rendered.contains("Article title: {{text}}"));
        assert!(rendered.contains("Article URL: https://example.org/{{target_language}}"));
        assert!(rendered.contains("Section: {{section_title}}"));
        assert!(rendered.ends_with("\n\n{{target_language}}"));
    }

    #[tokio::test]
    async fn sends_request_and_reads_non_streaming_response() {
        let app = Router::new().route(
            "/v1/chat/completions",
            post(
                |headers: HeaderMap, Json(payload): Json<Value>| async move {
                    assert!(headers.get("authorization").is_none());
                    assert_eq!(headers["accept"], "application/json");
                    assert_eq!(payload["model"], "local");
                    assert_eq!(payload["stream"], false);
                    assert_eq!(payload["messages"][0]["role"], "user");
                    assert!(payload.get("max_tokens").is_none());
                    assert!(payload.get("temperature").is_none());
                    assert!(payload.get("top_p").is_none());
                    assert!(payload.get("top_k").is_none());
                    assert!(payload.get("repeat_penalty").is_none());
                    let prompt = payload["messages"][0]["content"].as_str().unwrap();
                    assert!(prompt.contains("Simplified Chinese"));
                    assert!(prompt.contains("Article title: Article title"));
                    assert!(prompt.ends_with("The KV cache stores tensors."));
                    Json(json!({
                        "choices": [{
                            "message": {"content": "  译文  "},
                            "finish_reason": "stop"
                        }]
                    }))
                },
            ),
        );
        let (base_url, server) = serve(app).await;
        let result = test_client()
            .translate(
                &settings(base_url),
                "zh-CN",
                "Article title",
                "https://example.org/a",
                "KV cache",
                "The KV cache stores tensors.",
            )
            .await
            .unwrap();
        server.abort();
        assert_eq!(result, "译文");
    }

    #[tokio::test]
    async fn sends_bearer_key_without_sampling_overrides() {
        let app = Router::new().route(
            "/v1/chat/completions",
            post(
                |headers: HeaderMap, Json(payload): Json<Value>| async move {
                    assert_eq!(headers["authorization"], "Bearer secret");
                    assert!(payload.get("temperature").is_none());
                    assert!(payload.get("top_p").is_none());
                    assert!(payload.get("top_k").is_none());
                    assert!(payload.get("repeat_penalty").is_none());
                    assert!(payload.get("max_tokens").is_none());
                    Json(json!({
                        "choices": [{
                            "message": {"content": "hello"},
                            "finish_reason": "stop"
                        }]
                    }))
                },
            ),
        );
        let (base_url, server) = serve(app).await;
        let mut settings = settings(base_url);
        settings.api_key = "secret".into();
        let result = test_client()
            .translate(&settings, "en", "", "", "", "你好")
            .await
            .unwrap();
        server.abort();
        assert_eq!(result, "hello");
    }

    #[tokio::test]
    async fn rejects_invalid_placeholders_without_pausing() {
        let requests = Arc::new(AtomicUsize::new(0));
        let counter = requests.clone();
        let app = Router::new().route(
            "/v1/chat/completions",
            post(move || {
                counter.fetch_add(1, Ordering::SeqCst);
                async { Json(json!({"choices": [{"message": {"content": "Set ⟦0⟧."}, "finish_reason": "stop"}]})) }
            }),
        );
        let (base_url, server) = serve(app).await;
        let error = test_client()
            .translate(
                &settings(base_url),
                "en",
                "",
                "",
                "",
                "Set ⟦0⟧ to 128, then ⟦1⟧.",
            )
            .await
            .unwrap_err();
        server.abort();
        assert!(matches!(
            error,
            AppError::Client {
                status: StatusCode::BAD_GATEWAY,
                code: "translation_failed",
                ..
            }
        ));
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn recursively_splits_truncated_output() {
        let requests = Arc::new(AtomicUsize::new(0));
        let counter = requests.clone();
        let app = Router::new().route(
            "/v1/chat/completions",
            post(move |Json(payload): Json<Value>| {
                let counter = counter.clone();
                async move {
                    counter.fetch_add(1, Ordering::SeqCst);
                    let source = payload["messages"][0]["content"].as_str().unwrap();
                    let source = source.rsplit("\n\n").next().unwrap();
                    if source.split_whitespace().count() > 20 {
                        Json(json!({"choices": [{"message": {"content": "partial"}, "finish_reason": "length"}]}))
                    } else {
                        Json(json!({"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]}))
                    }
                }
            }),
        );
        let (base_url, server) = serve(app).await;
        let settings = settings(base_url);
        let result = test_client()
            .translate(&settings, "en", "", "", "", &"word ".repeat(40))
            .await
            .unwrap();
        server.abort();
        assert!(requests.load(Ordering::SeqCst) > 1);
        assert!(result.split_whitespace().all(|part| part == "ok"));
    }

    #[tokio::test]
    async fn retries_transient_failure_then_pauses_and_probes() {
        let healthy = Arc::new(AtomicBool::new(false));
        let requests = Arc::new(AtomicUsize::new(0));
        let app = Router::new().route(
            "/v1/chat/completions",
            post({
                let healthy = healthy.clone();
                let requests = requests.clone();
                move || {
                    let healthy = healthy.clone();
                    let requests = requests.clone();
                    async move {
                        requests.fetch_add(1, Ordering::SeqCst);
                        if healthy.load(Ordering::SeqCst) {
                            (StatusCode::OK, completion("ok"))
                        } else {
                            (StatusCode::SERVICE_UNAVAILABLE, String::new())
                        }
                    }
                }
            }),
        );
        let (base_url, server) = serve(app).await;
        let client = test_client();
        let settings = settings(base_url);
        let error = client
            .translate(&settings, "en", "", "", "", "hello")
            .await
            .unwrap_err();
        assert!(matches!(
            error,
            AppError::Client {
                status: StatusCode::SERVICE_UNAVAILABLE,
                code: "translation_paused",
                ..
            }
        ));
        assert_eq!(requests.load(Ordering::SeqCst), 3);
        assert!(matches!(
            client.translate(&settings, "en", "", "", "", "hello").await,
            Err(AppError::Client {
                status: StatusCode::SERVICE_UNAVAILABLE,
                ..
            })
        ));
        assert_eq!(requests.load(Ordering::SeqCst), 3);

        healthy.store(true, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(40)).await;
        assert_eq!(
            client
                .translate(&settings, "en", "", "", "", "hello")
                .await
                .unwrap(),
            "ok"
        );
        assert_eq!(requests.load(Ordering::SeqCst), 4);
        server.abort();
    }

    #[tokio::test]
    async fn authentication_error_pauses_only_the_matching_profile() {
        let requests = Arc::new(AtomicUsize::new(0));
        let app = Router::new().route(
            "/v1/chat/completions",
            post({
                let requests = requests.clone();
                move |headers: HeaderMap| {
                    let requests = requests.clone();
                    async move {
                        requests.fetch_add(1, Ordering::SeqCst);
                        if headers.get("authorization").and_then(|v| v.to_str().ok())
                            == Some("Bearer good")
                        {
                            (StatusCode::OK, completion("ok"))
                        } else {
                            (StatusCode::UNAUTHORIZED, String::new())
                        }
                    }
                }
            }),
        );
        let (base_url, server) = serve(app).await;
        let client = test_client();
        let mut bad = settings(base_url.clone());
        bad.api_key = "bad".into();
        assert!(matches!(
            client.translate(&bad, "en", "", "", "", "hello").await,
            Err(AppError::Client {
                status: StatusCode::SERVICE_UNAVAILABLE,
                ..
            })
        ));
        assert!(matches!(
            client.translate(&bad, "en", "", "", "", "hello").await,
            Err(AppError::Client {
                status: StatusCode::SERVICE_UNAVAILABLE,
                ..
            })
        ));
        assert_eq!(requests.load(Ordering::SeqCst), 1);

        let mut good = settings(base_url);
        good.api_key = "good".into();
        assert_eq!(
            client
                .translate(&good, "en", "", "", "", "hello")
                .await
                .unwrap(),
            "ok"
        );
        assert_eq!(requests.load(Ordering::SeqCst), 2);
        server.abort();
    }

    #[tokio::test]
    async fn enforces_shared_concurrency_per_endpoint() {
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let app = Router::new().route(
            "/v1/chat/completions",
            post({
                let active = active.clone();
                let peak = peak.clone();
                move || {
                    let active = active.clone();
                    let peak = peak.clone();
                    async move {
                        let current = active.fetch_add(1, Ordering::SeqCst) + 1;
                        peak.fetch_max(current, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(20)).await;
                        active.fetch_sub(1, Ordering::SeqCst);
                        Json(json!({"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]}))
                    }
                }
            }),
        );
        let (base_url, server) = serve(app).await;
        let client = Arc::new(test_client());
        let settings = settings(base_url);
        let (first, second) = tokio::join!(
            client.translate(&settings, "en", "", "", "", "one"),
            client.translate(&settings, "en", "", "", "", "two"),
        );
        server.abort();
        assert_eq!(first.unwrap(), "ok");
        assert_eq!(second.unwrap(), "ok");
        assert!(peak.load(Ordering::SeqCst) <= 1);
    }

    #[tokio::test]
    async fn retries_empty_content_once() {
        let requests = Arc::new(AtomicUsize::new(0));
        let app = Router::new().route(
            "/v1/chat/completions",
            post({
                let requests = requests.clone();
                move || {
                    let requests = requests.clone();
                    async move {
                        if requests.fetch_add(1, Ordering::SeqCst) == 0 {
                            (StatusCode::OK, completion(""))
                        } else {
                            (StatusCode::OK, completion("ok"))
                        }
                    }
                }
            }),
        );
        let (base_url, server) = serve(app).await;
        let result = test_client()
            .translate(&settings(base_url), "en", "", "", "", "hello")
            .await
            .unwrap();
        server.abort();
        assert_eq!(result, "ok");
        assert_eq!(requests.load(Ordering::SeqCst), 2);
    }
}
