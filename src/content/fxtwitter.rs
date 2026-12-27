use ammonia::clean_text;
use serde_json::Value;
use url::Url;

use super::{ContentError, ExtractedDocument, extract_document};

pub(super) fn status_id(url: &Url) -> Option<&str> {
    let host = url.host_str()?;
    let host = host
        .strip_prefix("www.")
        .or_else(|| host.strip_prefix("mobile."))
        .unwrap_or(host);
    if url.port().is_some() || !matches!(host, "x.com" | "twitter.com") {
        return None;
    }
    let path = url
        .path()
        .trim_end_matches('/')
        .split('/')
        .collect::<Vec<_>>();
    let id = match path.as_slice() {
        ["", "i", "web", "status", id] | ["", "status", id] => *id,
        ["", handle, "status", id] | ["", handle, "status", id, "photo" | "video", _]
            if !handle.is_empty() =>
        {
            *id
        }
        _ => return None,
    };
    (!id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())).then_some(id)
}

pub(super) fn extract(url: &Url, id: &str, body: &[u8]) -> Result<ExtractedDocument, ContentError> {
    let data: Value = serde_json::from_slice(body).map_err(|_| ContentError::EmptyContent)?;
    let tweet = &data["tweet"];
    if data["code"] != 200 || tweet["id"] != id {
        return Err(ContentError::EmptyContent);
    }
    let article = &tweet["article"];
    let author = tweet["author"]["name"]
        .as_str()
        .or_else(|| tweet["author"]["screen_name"].as_str())
        .unwrap_or("");
    let text = tweet["text"].as_str().unwrap_or("").trim();
    let title = article["title"]
        .as_str()
        .unwrap_or_else(|| text.lines().next().unwrap_or("").trim());
    let mut html = format!(
        r#"<head><title>{}</title><meta name="author" content="{}"></head><body><article>"#,
        clean_text(title),
        clean_text(author)
    );
    if let Some(blocks) = article["content"]["blocks"].as_array().filter(|blocks| {
        blocks
            .iter()
            .any(|b| b["text"].as_str().is_some_and(|s| !s.trim().is_empty()))
    }) {
        let mut list = "";
        for block in blocks {
            let Some(line) = block["text"].as_str().filter(|s| !s.trim().is_empty()) else {
                continue;
            };
            let (tag, group) = match block["type"].as_str() {
                Some("header-one") => ("h1", ""),
                Some("header-two") => ("h2", ""),
                Some("header-three") => ("h3", ""),
                Some("blockquote") => ("blockquote", ""),
                Some("code-block") => ("pre", ""),
                Some("ordered-list-item") => ("li", "ol"),
                Some("unordered-list-item") => ("li", "ul"),
                _ => ("p", ""),
            };
            if group != list {
                if !list.is_empty() {
                    html.push_str(&format!("</{list}>"));
                }
                if !group.is_empty() {
                    html.push_str(&format!("<{group}>"));
                }
                list = group;
            }
            html.push_str(&format!(
                "<{tag}>{}</{tag}>",
                clean_text(line).replace('\n', "<br>")
            ));
        }
        if !list.is_empty() {
            html.push_str(&format!("</{list}>"));
        }
    } else if !text.is_empty() {
        html.push_str(&format!(
            "<p>{}</p>",
            clean_text(text).replace('\n', "<br>")
        ));
    } else {
        return Err(ContentError::EmptyContent);
    }
    html.push_str("</article></body>");
    let mut document = extract_document(url.as_str(), html.into_bytes())?;
    document.published_at = tweet["created_timestamp"]
        .as_i64()
        .and_then(|v| v.checked_mul(1000));
    Ok(document)
}
