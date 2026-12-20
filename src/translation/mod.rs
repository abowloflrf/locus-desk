pub(crate) mod client;
pub(crate) mod segments;

use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, Weak},
    time::{Duration, Instant},
};

use tokio::sync::OnceCell;

use crate::{error::AppResult, library::LibraryContent};

pub(crate) const DEFAULT_PROMPT_TEMPLATE: &str = "Translate the following text into {{target_language}} (Article title: {{article_title}}; Article URL: {{article_url}}; Section: {{section_title}}). Note that you should only output the translated result without any additional explanation:\n\n{{text}}";
pub(crate) const DEFAULT_TEMPERATURE: f64 = 0.7;
pub(crate) const DEFAULT_TOP_P: f64 = 0.6;
pub(crate) const DEFAULT_TOP_K: i64 = 20;
pub(crate) const DEFAULT_REPEAT_PENALTY: f64 = 1.05;

#[derive(Clone, serde::Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Settings {
    pub base_url: String,
    pub model: String,
    #[serde(skip_serializing)]
    pub api_key: String,
    pub max_concurrency: i64,
    pub max_input_characters: i64,
    pub max_output_tokens: i64,
    pub timeout_seconds: i64,
}

pub(crate) struct Prepared {
    pub html: String,
    pub segments: Vec<segments::Segment>,
    workspace: i64,
    uid: String,
    version: u32,
    created: Instant,
}

type Flight = OnceCell<AppResult<(String, bool)>>;

#[derive(Default)]
pub(crate) struct Translations {
    pub client: client::Client,
    articles: Mutex<VecDeque<Arc<Prepared>>>,
    flights: Mutex<HashMap<String, Weak<Flight>>>,
}

impl Translations {
    pub fn lookup(&self, workspace: i64, uid: &str, version: u32) -> Option<Arc<Prepared>> {
        let mut articles = self.articles.lock().unwrap();
        articles.retain(|entry| entry.created.elapsed() < Duration::from_secs(300));
        articles
            .iter()
            .find(|entry| {
                entry.workspace == workspace && entry.uid == uid && entry.version == version
            })
            .cloned()
    }

    pub fn prepare(&self, workspace: i64, uid: &str, content: &LibraryContent) -> Arc<Prepared> {
        if let Some(article) = self.lookup(workspace, uid, content.content_version) {
            return article;
        }
        let (html, segments) = segments::prepare(&content.safe_html, &content.plain_text);
        let article = Arc::new(Prepared {
            html,
            segments,
            workspace,
            uid: uid.into(),
            version: content.content_version,
            created: Instant::now(),
        });
        let mut articles = self.articles.lock().unwrap();
        articles.push_front(article.clone());
        articles.truncate(8);
        article
    }

    // Only live subscribers retain a flight. Cancellation drops the upstream future.
    pub fn flight(&self, key: &str) -> Arc<Flight> {
        let mut flights = self.flights.lock().unwrap();
        flights.retain(|_, flight| flight.strong_count() != 0);
        if let Some(active) = flights.get(key).and_then(Weak::upgrade) {
            tracing::debug!("joined in-flight translation");
            return active;
        }
        let flight = Arc::new(OnceCell::new());
        flights.insert(key.to_owned(), Arc::downgrade(&flight));
        flight
    }
}
