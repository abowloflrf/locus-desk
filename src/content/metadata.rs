use std::{collections::HashSet, sync::LazyLock};

use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime};
use scraper::{ElementRef, Html, Selector};
use url::Url;

use super::scoring::effective_str_len;

const MAX_URL_BYTES: usize = 8_192;
const MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR: usize = 8;
const MAX_JSON_LD_SCRIPTS: usize = 8;
const MAX_JSON_LD_BYTES: usize = 256 * 1024;
const MAX_JSON_LD_NODES: usize = 128;
const MAX_JSON_LD_DEPTH: usize = 8;

static SELECTOR_JSON_LD: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse("script[type=\"application/ld+json\"]").expect("valid JSON-LD selector")
});
static SELECTOR_CANONICAL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("link[href][rel]").expect("valid canonical selector"));
static SELECTOR_H1: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("h1").expect("valid h1 selector"));
static SELECTOR_TITLE: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("title").expect("valid title selector"));
static SELECTOR_TIME_DATETIME: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("time[datetime]").expect("valid time selector"));
static SELECTOR_BYLINE: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse(
        ".byline, .author, .author-name, .post-author, .article-author, \
         [class*=\"byline\"], [class*=\"author-name\"]",
    )
    .expect("valid byline selector")
});
static SELECTOR_ITEMPROP_NAME: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("[itemprop=\"name\"]").expect("valid itemprop name selector"));

static SELECTOR_OG_TITLE: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[property=\"og:title\"]").expect("valid selector"));
static SELECTOR_TWITTER_TITLE: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[name=\"twitter:title\"]").expect("valid selector"));
static SELECTOR_OG_SITE_NAME: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[property=\"og:site_name\"]").expect("valid selector"));
static SELECTOR_APP_NAME: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[name=\"application-name\"]").expect("valid selector"));

static SELECTOR_META_DESCRIPTION: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[name=\"description\"]").expect("valid selector"));
static SELECTOR_OG_DESCRIPTION: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[property=\"og:description\"]").expect("valid selector"));
static SELECTOR_TWITTER_DESCRIPTION: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse("meta[name=\"twitter:description\"]").expect("valid selector")
});

static SELECTOR_META_AUTHOR: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse(
        "meta[name=\"author\"], meta[name=\"parsely-author\"], meta[name=\"sailthru.author\"], \
         meta[name=\"dc.creator\"], meta[name=\"DC.creator\"], meta[itemprop=\"author\"]",
    )
    .expect("valid selector")
});
static SELECTOR_META_ARTICLE_AUTHOR: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("meta[property=\"article:author\"]").expect("valid selector"));
static SELECTOR_ITEMPROP_AUTHOR: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("[itemprop=\"author\"]").expect("valid selector"));
static SELECTOR_REL_AUTHOR: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("[rel=\"author\"]").expect("valid selector"));

static PUBLISHED_META_SELECTORS: LazyLock<Vec<(Selector, &'static str)>> = LazyLock::new(|| {
    [
        (
            "meta[property=\"article:published_time\"], meta[name=\"article:published_time\"], meta[property=\"og:article:published_time\"]",
            "content",
        ),
        ("meta[itemprop~=\"datePublished\"]", "content"),
        ("time[itemprop~=\"datePublished\"]", "datetime"),
        (
            "meta[name=\"pubdate\"], meta[name=\"publishdate\"], meta[name=\"parsely-pub-date\"], \
             meta[name=\"sailthru.date\"], meta[name=\"citation_publication_date\"], \
             meta[name=\"DC.date.issued\"], meta[name=\"dc.date.issued\"], meta[name=\"dcterms.issued\"]",
            "content",
        ),
    ]
    .into_iter()
    .map(|(sel, attr)| (Selector::parse(sel).expect("valid date selector"), attr))
    .collect()
});

static SELECTOR_TIME_PUBDATE: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("time[pubdate]").expect("valid pubdate selector"));

#[derive(Debug, Default)]
pub(crate) struct ExtractedMetadata {
    pub canonical_url: Option<String>,
    pub title: Option<String>,
    pub author: Option<String>,
    pub published_at: Option<i64>,
    pub excerpt: String,
}

#[derive(Debug, Default)]
struct JsonLdMetadata {
    headline: Option<String>,
    authors: Vec<String>,
    published_at: Option<i64>,
    description: Option<String>,
    site_name: Option<String>,
}

pub(crate) fn extract_metadata(
    document: &Html,
    main_container: Option<ElementRef<'_>>,
    final_url: &Url,
) -> ExtractedMetadata {
    let canonical_url = extract_canonical_url(document, final_url);
    let json_ld = extract_json_ld(document, final_url, canonical_url.as_deref());
    let title = extract_title(document, main_container, final_url, &json_ld);
    let author = extract_author(document, main_container, &json_ld);
    let published_at = extract_published_at(document, main_container, &json_ld);
    let excerpt = extract_description(document, &json_ld).unwrap_or_default();

    ExtractedMetadata {
        canonical_url,
        title,
        author,
        published_at,
        excerpt,
    }
}

pub(crate) fn extract_canonical_url(document: &Html, final_url: &Url) -> Option<String> {
    for element in document.select(&SELECTOR_CANONICAL) {
        let is_canonical = element.attr("rel").is_some_and(|value| {
            value
                .split_ascii_whitespace()
                .any(|token| token.eq_ignore_ascii_case("canonical"))
        });
        if !is_canonical {
            continue;
        }
        let Some(href) = element.attr("href") else {
            continue;
        };
        let Ok(mut candidate) = final_url.join(href) else {
            continue;
        };
        if !matches!(candidate.scheme(), "http" | "https")
            || has_userinfo(&candidate)
            || candidate.host_str() != final_url.host_str()
        {
            continue;
        }
        candidate.set_fragment(None);
        if candidate.as_str().len() <= MAX_URL_BYTES {
            return Some(candidate.to_string());
        }
    }
    None
}

fn extract_json_ld(
    document: &Html,
    final_url: &Url,
    canonical_url: Option<&str>,
) -> JsonLdMetadata {
    let mut page_urls = vec![final_url.clone()];
    if let Some(canonical) = canonical_url.and_then(|value| Url::parse(value).ok()) {
        page_urls.push(canonical);
    }

    let mut matched_meta: Option<JsonLdMetadata> = None;
    let mut fallback_meta: Option<JsonLdMetadata> = None;
    let mut site_name: Option<String> = None;
    let mut remaining = MAX_JSON_LD_NODES;

    for script in document.select(&SELECTOR_JSON_LD).take(MAX_JSON_LD_SCRIPTS) {
        let text = script.text().collect::<String>();
        if text.len() > MAX_JSON_LD_BYTES {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        walk_json_ld(
            &value,
            &page_urls,
            0,
            &mut remaining,
            &mut matched_meta,
            &mut fallback_meta,
            &mut site_name,
        );
    }

    let mut combined = matched_meta.unwrap_or_default();
    if let Some(fallback) = fallback_meta {
        if combined.headline.is_none() {
            combined.headline = fallback.headline;
        }
        if combined.authors.is_empty() {
            combined.authors = fallback.authors;
        }
        if combined.published_at.is_none() {
            combined.published_at = fallback.published_at;
        }
        if combined.description.is_none() {
            combined.description = fallback.description;
        }
        if combined.site_name.is_none() {
            combined.site_name = fallback.site_name;
        }
    }
    if combined.site_name.is_none() {
        combined.site_name = site_name;
    }
    combined
}

fn walk_json_ld(
    value: &serde_json::Value,
    page_urls: &[Url],
    depth: usize,
    remaining: &mut usize,
    matched_out: &mut Option<JsonLdMetadata>,
    fallback_out: &mut Option<JsonLdMetadata>,
    site_name_out: &mut Option<String>,
) {
    if depth > MAX_JSON_LD_DEPTH || *remaining == 0 {
        return;
    }
    *remaining -= 1;

    if site_name_out.is_none()
        && let Some(name) = value
            .get("publisher")
            .and_then(|p| p.get("name"))
            .and_then(|n| n.as_str())
            .map(collapse_whitespace)
            .filter(|v| !v.is_empty())
    {
        *site_name_out = Some(name);
    }

    let is_article_type = |kind: &serde_json::Value| {
        kind.as_str().is_some_and(|name| {
            matches!(
                name.rsplit('/').next(),
                Some(
                    "Article"
                        | "BlogPosting"
                        | "NewsArticle"
                        | "TechArticle"
                        | "ScholarlyArticle"
                        | "Report"
                )
            )
        })
    };
    let is_article = value.get("@type").is_some_and(|kind| {
        is_article_type(kind)
            || kind
                .as_array()
                .is_some_and(|kinds| kinds.iter().any(is_article_type))
    });

    if is_article {
        let identity = value.get("url").or_else(|| value.get("mainEntityOfPage"));
        let url_str = identity.and_then(|url| {
            url.as_str()
                .or_else(|| url.get("@id").and_then(|id| id.as_str()))
        });
        let matched = url_str.is_some_and(|url| {
            page_urls[0].join(url).ok().is_some_and(|mut candidate| {
                candidate.set_fragment(None);
                page_urls.contains(&candidate)
            })
        });

        let target = if matched {
            Some(matched_out.get_or_insert_with(JsonLdMetadata::default))
        } else if identity.is_none() {
            Some(fallback_out.get_or_insert_with(JsonLdMetadata::default))
        } else {
            None
        };

        if let Some(meta) = target {
            if meta.headline.is_none() {
                meta.headline = value
                    .get("headline")
                    .or_else(|| value.get("name"))
                    .and_then(|v| v.as_str())
                    .map(collapse_whitespace)
                    .filter(|v| !v.is_empty());
            }
            if meta.authors.is_empty() {
                meta.authors = extract_json_ld_authors(value);
            }
            if meta.published_at.is_none() {
                meta.published_at = value
                    .get("datePublished")
                    .and_then(|date| date.as_str())
                    .and_then(parse_published_at);
            }
            if meta.description.is_none() {
                meta.description = value
                    .get("description")
                    .and_then(|v| v.as_str())
                    .map(collapse_whitespace)
                    .filter(|v| !v.is_empty());
            }
            if meta.site_name.is_none() {
                meta.site_name = value
                    .get("publisher")
                    .and_then(|p| p.get("name"))
                    .and_then(|n| n.as_str())
                    .map(collapse_whitespace)
                    .filter(|v| !v.is_empty());
            }
        }
    }

    // Only traverse article containers, not embedded products, comments, or recommendations.
    let children: Vec<_> = if let Some(values) = value.as_array() {
        values.iter().take(*remaining).collect()
    } else {
        ["@graph", "mainEntity"]
            .iter()
            .filter_map(|key| value.get(*key))
            .collect()
    };
    for child in children {
        walk_json_ld(
            child,
            page_urls,
            depth + 1,
            remaining,
            matched_out,
            fallback_out,
            site_name_out,
        );
    }
}

fn extract_json_ld_authors(value: &serde_json::Value) -> Vec<String> {
    let mut names = Vec::new();
    let Some(author_field) = value.get("author").or_else(|| value.get("creator")) else {
        return names;
    };
    collect_json_ld_author_values(author_field, &mut names);
    names
}

fn collect_json_ld_author_values(value: &serde_json::Value, out: &mut Vec<String>) {
    match value {
        serde_json::Value::String(s) => {
            let cleaned = collapse_whitespace(s);
            if !cleaned.is_empty() {
                out.push(cleaned);
            }
        }
        serde_json::Value::Array(items) => {
            for item in items.iter().take(12) {
                collect_json_ld_author_values(item, out);
            }
        }
        serde_json::Value::Object(map) => {
            if let Some(name) = map
                .get("name")
                .and_then(|v| v.as_str())
                .map(collapse_whitespace)
                .filter(|v| !v.is_empty())
            {
                out.push(name);
            } else if let Some(given) = map.get("givenName").and_then(|v| v.as_str()) {
                let family = map.get("familyName").and_then(|v| v.as_str()).unwrap_or("");
                let full = collapse_whitespace(&format!("{given} {family}"));
                if !full.is_empty() {
                    out.push(full);
                }
            }
        }
        _ => {}
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TitleSource {
    OgTitle,
    JsonLdHeadline,
    MainHeading,
    TwitterTitle,
    DocumentTitle,
    FallbackHeading,
}

struct TitleCandidate {
    source: TitleSource,
    text: String,
    stripped_suffix: bool,
    had_site_suffix: bool,
}

fn extract_title(
    document: &Html,
    main_container: Option<ElementRef<'_>>,
    final_url: &Url,
    json_ld: &JsonLdMetadata,
) -> Option<String> {
    let site_hints = collect_site_hints(document, final_url, json_ld);
    let mut candidates: Vec<TitleCandidate> = Vec::new();

    let push_candidate =
        |candidates: &mut Vec<TitleCandidate>, source: TitleSource, raw: String| {
            let trimmed = collapse_whitespace(&raw);
            if trimmed.is_empty() {
                return;
            }
            if let Some(cleaned) = strip_site_suffix(&trimmed, &site_hints) {
                candidates.push(TitleCandidate {
                    source,
                    text: cleaned,
                    stripped_suffix: true,
                    had_site_suffix: false,
                });
                candidates.push(TitleCandidate {
                    source,
                    text: trimmed,
                    stripped_suffix: false,
                    had_site_suffix: true,
                });
            } else {
                candidates.push(TitleCandidate {
                    source,
                    text: trimmed,
                    stripped_suffix: false,
                    had_site_suffix: false,
                });
            }
        };

    if let Some(og) = first_meta_attr(document, &SELECTOR_OG_TITLE, "content") {
        push_candidate(&mut candidates, TitleSource::OgTitle, og);
    }
    if let Some(tw) = first_meta_attr(document, &SELECTOR_TWITTER_TITLE, "content") {
        push_candidate(&mut candidates, TitleSource::TwitterTitle, tw);
    }
    if let Some(headline) = &json_ld.headline {
        push_candidate(
            &mut candidates,
            TitleSource::JsonLdHeadline,
            headline.clone(),
        );
    }
    if let Some(container) = main_container
        && let Some(h1) = first_meaningful_heading(container)
    {
        push_candidate(&mut candidates, TitleSource::MainHeading, h1);
    }
    if let Some(doc_title) = first_text_bounded(document, &SELECTOR_TITLE) {
        push_candidate(&mut candidates, TitleSource::DocumentTitle, doc_title);
    }
    if let Some(doc_h1) = first_meaningful_document_h1(document) {
        push_candidate(&mut candidates, TitleSource::FallbackHeading, doc_h1);
    }

    if candidates.is_empty() {
        return None;
    }

    let token_sets: Vec<HashSet<String>> = candidates
        .iter()
        .map(|cand| normalized_title_tokens(&cand.text))
        .collect();

    let mut best_index = 0;
    let mut best_score = f64::NEG_INFINITY;

    for (idx, cand) in candidates.iter().enumerate() {
        let mut score: f64 = match cand.source {
            TitleSource::OgTitle => 1.00,
            TitleSource::JsonLdHeadline => 0.98,
            TitleSource::MainHeading => 0.94,
            TitleSource::TwitterTitle => 0.90,
            TitleSource::DocumentTitle => 0.80,
            TitleSource::FallbackHeading => 0.65,
        };

        // Cross-source agreement bonus: titles corroborated across distinct sources rank higher.
        let mut max_agreement = 0.0_f64;
        for (other_idx, other) in candidates.iter().enumerate() {
            if other.source == cand.source {
                continue;
            }
            let overlap = token_overlap(&token_sets[idx], &token_sets[other_idx]);
            if overlap > max_agreement {
                max_agreement = overlap;
            }
        }
        score += max_agreement * 0.35;

        if cand.stripped_suffix {
            score += 0.14;
        }
        if cand.had_site_suffix {
            score -= 0.18;
        }

        let lower = cand.text.to_ascii_lowercase();
        if site_hints.contains(&lower) {
            score -= 0.90;
        }
        let eff_len = effective_str_len(&cand.text);
        if eff_len < 3 {
            score -= 0.50;
        } else if eff_len > 180 {
            score -= 0.25;
        }
        if matches!(
            lower.as_str(),
            "home" | "index" | "untitled" | "404" | "not found" | "login" | "sign in"
        ) {
            score -= 0.60;
        }

        if score > best_score {
            best_score = score;
            best_index = idx;
        }
    }

    Some(candidates.swap_remove(best_index).text)
}

fn collect_site_hints(document: &Html, final_url: &Url, json_ld: &JsonLdMetadata) -> Vec<String> {
    let mut hints = Vec::new();
    for (selector, attr) in [
        (&*SELECTOR_OG_SITE_NAME, "content"),
        (&*SELECTOR_APP_NAME, "content"),
    ] {
        if let Some(value) = first_meta_attr(document, selector, attr) {
            hints.push(value.to_ascii_lowercase());
        }
    }
    if let Some(name) = &json_ld.site_name {
        hints.push(name.to_ascii_lowercase());
    }
    if let Some(host) = final_url.host_str() {
        let bare = host
            .strip_prefix("www.")
            .unwrap_or(host)
            .to_ascii_lowercase();
        hints.push(bare.clone());
        let labels: Vec<&str> = bare.split('.').collect();
        if labels.len() >= 2 {
            hints.push(labels[labels.len() - 2].to_owned());
        }
    }
    hints.sort();
    hints.dedup();
    hints
}

fn strip_site_suffix(title: &str, site_hints: &[String]) -> Option<String> {
    for (sep, allow_heuristic_brand) in [
        (" | ", true),
        (" :: ", true),
        (" » ", true),
        (" · ", true),
        (" — ", false),
        (" – ", false),
        (" - ", false),
    ] {
        if let Some((left, right)) = title.rsplit_once(sep) {
            let left_trimmed = left.trim();
            let right_trimmed = right.trim();
            if effective_str_len(left_trimmed) >= 10
                && (matches_known_site_hint(right_trimmed, site_hints)
                    || (allow_heuristic_brand
                        && is_likely_site_segment(right_trimmed, left_trimmed)))
            {
                return Some(left_trimmed.to_owned());
            }
        }
        if let Some((left, right)) = title.split_once(sep) {
            let left_trimmed = left.trim();
            let right_trimmed = right.trim();
            if effective_str_len(right_trimmed) >= 12
                && matches_known_site_hint(left_trimmed, site_hints)
            {
                return Some(right_trimmed.to_owned());
            }
        }
    }
    None
}

fn is_likely_site_segment(segment: &str, main_part: &str) -> bool {
    if segment.chars().any(|ch| ch.is_ascii_digit()) {
        return false;
    }
    let seg_len = effective_str_len(segment);
    let main_len = effective_str_len(main_part);
    let seg_words = segment.split_whitespace().count();
    (2..=28).contains(&seg_len) && seg_words <= 4 && main_len >= seg_len.saturating_mul(2)
}

fn matches_known_site_hint(segment: &str, site_hints: &[String]) -> bool {
    let lower = segment.to_ascii_lowercase();
    let compact: String = lower.chars().filter(|ch| ch.is_alphanumeric()).collect();
    if compact.len() < 2 {
        return false;
    }
    site_hints.iter().any(|hint| {
        if lower == *hint {
            return true;
        }
        let hint_compact: String = hint.chars().filter(|ch| ch.is_alphanumeric()).collect();
        hint_compact.len() >= 3
            && (compact == hint_compact
                || (compact.len() >= 4 && hint_compact.contains(&compact))
                || (hint_compact.len() >= 4 && compact.contains(&hint_compact)))
    })
}

fn normalized_title_tokens(text: &str) -> HashSet<String> {
    let mut tokens = HashSet::new();
    let mut ascii_buf = String::new();
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            ascii_buf.push(ch.to_ascii_lowercase());
        } else {
            if !ascii_buf.is_empty() {
                tokens.insert(std::mem::take(&mut ascii_buf));
            }
            if is_cjk_char(ch) {
                tokens.insert(ch.to_string());
            }
        }
    }
    if !ascii_buf.is_empty() {
        tokens.insert(ascii_buf);
    }
    tokens
}

fn token_overlap(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let shared = a.intersection(b).count() as f64;
    let denom = a.len().min(b.len()) as f64;
    (shared / denom).clamp(0.0, 1.0)
}

fn first_meaningful_heading(container: ElementRef<'_>) -> Option<String> {
    container
        .select(&SELECTOR_H1)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
        .find_map(|heading| {
            let text = collapse_whitespace(&heading.text().collect::<Vec<_>>().join(" "));
            (!text.is_empty() && text != "#").then_some(text)
        })
}

fn first_meaningful_document_h1(document: &Html) -> Option<String> {
    document
        .select(&SELECTOR_H1)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
        .find_map(|heading| {
            if heading
                .ancestors()
                .filter_map(ElementRef::wrap)
                .any(|el| matches!(el.value().name(), "nav" | "footer"))
            {
                return None;
            }
            let text = collapse_whitespace(&heading.text().collect::<Vec<_>>().join(" "));
            (!text.is_empty() && text != "#").then_some(text)
        })
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum AuthorSource {
    MetaAuthor,
    JsonLdAuthor,
    ItempropAuthor,
    RelAuthor,
    ArticleAuthorMeta,
    ContainerByline,
}

struct AuthorCandidate {
    source: AuthorSource,
    normalized: String,
    names_lower: HashSet<String>,
}

fn extract_author(
    document: &Html,
    main_container: Option<ElementRef<'_>>,
    json_ld: &JsonLdMetadata,
) -> Option<String> {
    let mut candidates: Vec<AuthorCandidate> = Vec::new();

    let mut push_raw = |source: AuthorSource, raw: &str| {
        if let Some((normalized, names_lower)) = sanitize_and_gate_author(raw) {
            candidates.push(AuthorCandidate {
                source,
                normalized,
                names_lower,
            });
        }
    };

    for element in document
        .select(&SELECTOR_META_AUTHOR)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
    {
        if let Some(content) = element.attr("content") {
            push_raw(AuthorSource::MetaAuthor, content);
        }
    }

    if !json_ld.authors.is_empty() {
        let joined = json_ld.authors.join(", ");
        push_raw(AuthorSource::JsonLdAuthor, &joined);
    }

    for element in document
        .select(&SELECTOR_META_ARTICLE_AUTHOR)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
    {
        if let Some(content) = element.attr("content") {
            push_raw(AuthorSource::ArticleAuthorMeta, content);
        }
    }

    for element in document
        .select(&SELECTOR_ITEMPROP_AUTHOR)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
    {
        if let Some(content) = element.attr("content") {
            push_raw(AuthorSource::ItempropAuthor, content);
            continue;
        }
        let text = element
            .select(&SELECTOR_ITEMPROP_NAME)
            .next()
            .map(|name_el| collapse_whitespace(&name_el.text().collect::<Vec<_>>().join(" ")))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| collapse_whitespace(&element.text().collect::<Vec<_>>().join(" ")));
        if !text.is_empty() {
            push_raw(AuthorSource::ItempropAuthor, &text);
        }
    }

    for element in document
        .select(&SELECTOR_REL_AUTHOR)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
    {
        let text = collapse_whitespace(&element.text().collect::<Vec<_>>().join(" "));
        if !text.is_empty() {
            push_raw(AuthorSource::RelAuthor, &text);
        }
    }

    if let Some(container) = main_container {
        for element in container
            .select(&SELECTOR_BYLINE)
            .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
        {
            if element
                .ancestors()
                .filter_map(ElementRef::wrap)
                .any(|el| matches!(el.value().name(), "nav" | "footer"))
            {
                continue;
            }
            let text = collapse_whitespace(&element.text().collect::<Vec<_>>().join(" "));
            if !text.is_empty() {
                push_raw(AuthorSource::ContainerByline, &text);
            }
        }
    }

    if candidates.is_empty() {
        return None;
    }

    // Pass 2: Rank gated author candidates using source trust, cross-source agreement, and name shape.
    let mut best_index = 0;
    let mut best_score = f64::NEG_INFINITY;

    for (idx, cand) in candidates.iter().enumerate() {
        let mut score: f64 = match cand.source {
            AuthorSource::MetaAuthor => 1.00,
            AuthorSource::JsonLdAuthor => 0.98,
            AuthorSource::ItempropAuthor => 0.90,
            AuthorSource::RelAuthor => 0.85,
            AuthorSource::ArticleAuthorMeta => 0.82,
            AuthorSource::ContainerByline => 0.76,
        };

        let corroborated = candidates.iter().any(|other| {
            other.source != cand.source && !cand.names_lower.is_disjoint(&other.names_lower)
        });
        if corroborated {
            score += 0.25;
        }

        let words = cand.normalized.split_whitespace().count();
        let chars = cand.normalized.chars().count();
        if (1..=4).contains(&words) && (2..=40).contains(&chars) {
            score += 0.08;
        }

        if score > best_score {
            best_score = score;
            best_index = idx;
        }
    }

    (best_score >= 0.50).then(|| candidates.swap_remove(best_index).normalized)
}

fn sanitize_and_gate_author(raw: &str) -> Option<(String, HashSet<String>)> {
    let mut cleaned = collapse_whitespace(raw);
    if cleaned.is_empty() {
        return None;
    }

    // Strip trailing metadata separated by bullets/pipes (e.g. "Jane Doe · Aug 24, 2026 · 5 min read").
    for sep in [" · ", " • ", " | ", " — "] {
        if let Some((head, tail)) = cleaned.split_once(sep)
            && (looks_like_date_or_read_time(tail) || tail.len() > 24)
        {
            cleaned = head.trim().to_owned();
        }
    }

    cleaned = strip_author_prefix(&cleaned).to_owned();
    let cleaned = cleaned.trim_matches(|ch: char| matches!(ch, ':' | '：' | '-' | '—' | ',' | ';'));
    if cleaned.is_empty() || cleaned.chars().count() > 140 {
        return None;
    }

    let parts = split_multi_authors(cleaned);
    let mut accepted = Vec::new();
    let mut seen_lower = HashSet::new();

    for part in parts {
        let candidate = strip_author_prefix(part.trim()).trim();
        if !is_valid_author_name(candidate) {
            continue;
        }
        let key = candidate.to_ascii_lowercase();
        if seen_lower.insert(key) {
            accepted.push(candidate.to_owned());
        }
    }

    if accepted.is_empty() {
        return None;
    }
    Some((accepted.join(", "), seen_lower))
}

fn strip_author_prefix(value: &str) -> &str {
    let trimmed = value.trim();
    for prefix in [
        "written by ",
        "posted by ",
        "authored by ",
        "author: ",
        "author:",
        "by ",
        "作者：",
        "作者:",
        "撰文：",
        "撰文:",
        "文/",
        "文｜",
        "文 ",
    ] {
        if trimmed.len() >= prefix.len()
            && trimmed
                .get(..prefix.len())
                .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
        {
            return trimmed[prefix.len()..].trim();
        }
    }
    trimmed
}

fn split_multi_authors(value: &str) -> Vec<&str> {
    let mut pieces = vec![value];
    for delim in [";", "、", " and ", " & ", ", "] {
        let mut next = Vec::new();
        for piece in pieces {
            let parts: Vec<&str> = piece.split(delim).collect();
            if parts.len() > 1
                && parts
                    .iter()
                    .all(|part| is_valid_author_name(strip_author_prefix(part.trim()).trim()))
            {
                next.extend(parts);
            } else {
                next.push(piece);
            }
        }
        pieces = next;
    }
    pieces
}

fn is_valid_author_name(value: &str) -> bool {
    let trimmed = value.trim();
    let char_count = trimmed.chars().count();
    if !(2..=80).contains(&char_count) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("www.")
        || lower.starts_with("//")
        || lower.contains("://")
        || (trimmed.contains('@') && trimmed.contains('.'))
    {
        return false;
    }
    if trimmed.contains('。')
        || trimmed.contains('!')
        || trimmed.contains('?')
        || trimmed.contains('！')
        || trimmed.contains('？')
        || has_sentence_period(trimmed)
    {
        return false;
    }
    if trimmed.split_whitespace().count() > 8 {
        return false;
    }
    if !trimmed.chars().any(char::is_alphabetic) {
        return false;
    }
    if parse_published_at(trimmed).is_some() || looks_like_date_or_read_time(trimmed) {
        return false;
    }
    !matches!(
        lower.as_str(),
        "admin"
            | "administrator"
            | "staff"
            | "editor"
            | "editors"
            | "editorial"
            | "editorial team"
            | "editorial staff"
            | "team"
            | "anonymous"
            | "unknown"
            | "guest"
            | "share"
            | "read more"
            | "comments"
            | "subscribe"
            | "login"
            | "sign in"
            | "home"
            | "管理员"
            | "佚名"
            | "未知"
            | "编辑"
            | "匿名"
    )
}

fn has_sentence_period(value: &str) -> bool {
    for (left, _) in value.match_indices(". ") {
        let word = value[..left]
            .rsplit(|ch: char| ch.is_whitespace())
            .next()
            .unwrap_or("");
        let lower = word.to_ascii_lowercase();
        let is_initial_or_honorific = word.chars().count() <= 1
            || matches!(
                lower.as_str(),
                "dr" | "mr" | "mrs" | "ms" | "prof" | "jr" | "sr" | "st" | "ph.d"
            );
        if !is_initial_or_honorific {
            return true;
        }
    }
    false
}

fn looks_like_date_or_read_time(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    if lower.contains("min read")
        || lower.contains("minute read")
        || lower.contains("mins read")
        || lower.contains("阅读")
        || lower.contains("分钟")
    {
        return true;
    }
    looks_like_formatted_date(value)
}

fn extract_description(document: &Html, json_ld: &JsonLdMetadata) -> Option<String> {
    first_meta_attr(document, &SELECTOR_META_DESCRIPTION, "content")
        .or_else(|| first_meta_attr(document, &SELECTOR_OG_DESCRIPTION, "content"))
        .or_else(|| first_meta_attr(document, &SELECTOR_TWITTER_DESCRIPTION, "content"))
        .or_else(|| json_ld.description.clone())
}

fn extract_published_at(
    document: &Html,
    main_container: Option<ElementRef<'_>>,
    json_ld: &JsonLdMetadata,
) -> Option<i64> {
    for (selector, attribute) in PUBLISHED_META_SELECTORS.iter() {
        if let Some(timestamp) = document
            .select(selector)
            .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
            .filter_map(|element| element.attr(attribute))
            .find_map(|value| parse_published_at(value.trim()))
        {
            return Some(timestamp);
        }
    }

    if let Some(timestamp) = json_ld.published_at {
        return Some(timestamp);
    }

    if let Some(timestamp) = document
        .select(&SELECTOR_TIME_PUBDATE)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
        .filter_map(|element| element.attr("datetime"))
        .find_map(|value| parse_published_at(value.trim()))
    {
        return Some(timestamp);
    }

    // Contextual <time datetime> ranker inside the main container header/byline region.
    if let Some(container) = main_container {
        return extract_contextual_time_date(container);
    }
    None
}

fn extract_contextual_time_date(container: ElementRef<'_>) -> Option<i64> {
    let mut best: Option<(f64, i64)> = None;

    for (index, time_el) in container
        .select(&SELECTOR_TIME_DATETIME)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
        .enumerate()
    {
        let Some(datetime) = time_el.attr("datetime").map(str::trim) else {
            continue;
        };
        let Some(timestamp) = parse_published_at(datetime) else {
            continue;
        };

        let own_text = collapse_whitespace(&time_el.text().collect::<Vec<_>>().join(" "));
        let preceding_text = collect_preceding_inline_context(time_el);
        let attr_context = collect_time_attr_context(time_el);

        if has_negative_date_cue(&own_text)
            || has_negative_date_cue(&preceding_text)
            || has_negative_date_cue(&attr_context)
        {
            continue;
        }

        let in_header_or_meta = is_in_header_or_meta_region(time_el, container);
        let positive_cue = has_positive_date_cue(&own_text)
            || has_positive_date_cue(&preceding_text)
            || has_positive_date_cue(&attr_context);
        let text_is_date = looks_like_formatted_date(&own_text);

        if !positive_cue && !(in_header_or_meta && text_is_date) {
            continue;
        }

        let mut score: f64 = 0.0;
        if positive_cue {
            score += 2.0;
        }
        if in_header_or_meta {
            score += 1.5;
        }
        if text_is_date {
            score += 1.0;
        }
        score -= (index as f64) * 0.25;

        if best.is_none_or(|(best_score, _)| score > best_score) {
            best = Some((score, timestamp));
        }
    }

    best.map(|(_, ts)| ts)
}

fn collect_preceding_inline_context(time_el: ElementRef<'_>) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut total_chars = 0_usize;

    for sibling in time_el.prev_siblings() {
        match sibling.value() {
            scraper::Node::Text(text) => {
                let cleaned = collapse_whitespace(text);
                if !cleaned.is_empty() {
                    total_chars += cleaned.chars().count();
                    parts.push(cleaned);
                }
            }
            scraper::Node::Element(el) => {
                if el.name() == "time" {
                    break;
                }
                if let Some(el_ref) = ElementRef::wrap(sibling) {
                    if el_ref.select(&SELECTOR_TIME_DATETIME).next().is_some() {
                        break;
                    }
                    let cleaned = collapse_whitespace(&el_ref.text().collect::<Vec<_>>().join(" "));
                    if !cleaned.is_empty() {
                        total_chars += cleaned.chars().count();
                        parts.push(cleaned);
                    }
                }
            }
            _ => {}
        }
        if total_chars >= 64 {
            break;
        }
    }

    parts.reverse();
    parts.join(" ")
}

fn collect_time_attr_context(time_el: ElementRef<'_>) -> String {
    let mut ctx = String::new();
    for el in
        std::iter::once(time_el).chain(time_el.ancestors().take(2).filter_map(ElementRef::wrap))
    {
        for attr in ["class", "id", "itemprop"] {
            if let Some(value) = el.attr(attr) {
                ctx.push(' ');
                ctx.push_str(value);
            }
        }
    }
    ctx
}

fn is_in_header_or_meta_region(time_el: ElementRef<'_>, container: ElementRef<'_>) -> bool {
    for ancestor in time_el.ancestors().filter_map(ElementRef::wrap) {
        if ancestor.id() == container.id() {
            break;
        }
        let tag = ancestor.value().name();
        if tag == "header" {
            return true;
        }
        if matches!(tag, "aside" | "footer" | "nav") {
            return false;
        }
        for attr in ["class", "id"] {
            if let Some(value) = ancestor.attr(attr) {
                let lower = value.to_ascii_lowercase();
                if lower.contains("meta")
                    || lower.contains("byline")
                    || lower.contains("header")
                    || lower.contains("date")
                    || lower.contains("post-info")
                    || lower.contains("article-info")
                {
                    return true;
                }
            }
        }
    }
    false
}

fn has_negative_date_cue(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "updated",
        "modified",
        "edited",
        "revised",
        "last update",
        "event",
        "deadline",
        "expires",
        "copyright",
        "更新",
        "修改",
        "编辑于",
        "截止",
    ]
    .iter()
    .any(|cue| lower.contains(cue))
}

fn has_positive_date_cue(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "published",
        "posted",
        "written on",
        "pubdate",
        "post-date",
        "entry-date",
        "article-date",
        "publish-date",
        "发布",
        "发表",
    ]
    .iter()
    .any(|cue| lower.contains(cue))
}

fn looks_like_formatted_date(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return false;
    }
    if parse_published_at(trimmed).is_some() {
        return true;
    }
    let has_year = trimmed
        .split(|ch: char| !ch.is_ascii_digit())
        .any(|digits| digits.len() == 4 && matches!(digits.parse::<u16>(), Ok(1990..=2100)));
    if !has_year {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ]
    .iter()
    .any(|m| lower.contains(m))
        || trimmed.contains('月')
        || trimmed.contains('-')
        || trimmed.contains('/')
        || trimmed.contains('.')
}

pub(crate) fn parse_published_at(value: &str) -> Option<i64> {
    let value = value.trim();
    if value.is_empty() || value.len() > 64 {
        return None;
    }

    if let Ok(dt) = DateTime::parse_from_rfc3339(value) {
        return valid_year_millis(dt.year(), dt.timestamp_millis());
    }
    if let Ok(dt) = DateTime::parse_from_rfc2822(value) {
        return valid_year_millis(dt.year(), dt.timestamp_millis());
    }
    for format in [
        "%Y-%m-%dT%H:%M:%S%.f%z",
        "%Y-%m-%dT%H:%M:%S%z",
        "%Y-%m-%d %H:%M:%S%z",
    ] {
        if let Ok(dt) = DateTime::parse_from_str(value, format) {
            return valid_year_millis(dt.year(), dt.timestamp_millis());
        }
    }
    for format in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
    ] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(value, format) {
            return valid_year_millis(dt.year(), dt.and_utc().timestamp_millis());
        }
    }
    for format in [
        "%Y-%m-%d",
        "%Y/%m/%d",
        "%B %d, %Y",
        "%b %d, %Y",
        "%d %B %Y",
        "%d %b %Y",
        "%Y年%m月%d日",
    ] {
        if let Ok(date) = NaiveDate::parse_from_str(value, format)
            && let Some(dt) = date.and_hms_opt(0, 0, 0)
        {
            return valid_year_millis(date.year(), dt.and_utc().timestamp_millis());
        }
    }
    None
}

fn valid_year_millis(year: i32, millis: i64) -> Option<i64> {
    (1990..=2100).contains(&year).then_some(millis)
}

fn first_meta_attr(document: &Html, selector: &Selector, attribute: &str) -> Option<String> {
    document.select(selector).find_map(|element| {
        element
            .attr(attribute)
            .map(collapse_whitespace)
            .filter(|value| !value.is_empty())
    })
}

fn first_text_bounded(document: &Html, selector: &Selector) -> Option<String> {
    document
        .select(selector)
        .take(MAX_METADATA_TEXT_CANDIDATES_PER_SELECTOR)
        .find_map(|element| {
            let value = collapse_whitespace(&element.text().collect::<Vec<_>>().join(" "));
            (!value.is_empty()).then_some(value)
        })
}

pub(crate) fn collapse_whitespace(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn has_userinfo(url: &Url) -> bool {
    let Some((_, remainder)) = url.as_str().split_once("://") else {
        return false;
    };
    let authority_end = remainder.find(['/', '?', '#']).unwrap_or(remainder.len());
    remainder[..authority_end].contains('@')
}

fn is_cjk_char(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_current_article_in_json_ld_graph_despite_unrelated_or_invalid_dates() {
        let document = Html::parse_document(
            r#"
            <link rel="canonical" href="https://example.com/story">
            <meta property="article:published_time" content="invalid">
            <script type="application/ld+json">invalid json</script>
            <script type="application/ld+json">[{"@graph": [
              {"@type":"Article","url":"https://example.com/other","datePublished":"2026-08-06"},
              {"@type":"Product","datePublished":"2026-08-07"},
              {"@type":"Article","datePublished":"2026-08-08"},
              {"@type":"WebPage","mainEntity":{
                "@type":["CreativeWork","https://schema.org/BlogPosting"],
                "mainEntityOfPage":{"@id":"https://example.com/story"},
                "datePublished":"2026-09-03"
              }}
            ]}]</script>
        "#,
        );
        let url = Url::parse("https://example.com/story?ref=feed").unwrap();
        let meta = extract_metadata(&document, None, &url);

        assert_eq!(meta.published_at, parse_published_at("2026-09-03"));
    }
}
