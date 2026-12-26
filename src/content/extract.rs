use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

use ammonia::{Builder, UrlRelative};
use scraper::{ElementRef, Html, Selector};
use url::Url;

use super::{
    ContentError, MAX_READER_BYTES, MAX_SOURCE_BYTES,
    metadata::{collapse_whitespace, extract_metadata, has_userinfo},
    scoring::{
        ExtractionQuality, assess_extraction_quality, prune_boilerplate_blocks,
        select_content_container,
    },
};
use crate::hash::sha256_hex;

const MAX_URL_BYTES: usize = 8_192;
const MAX_TITLE_CHARACTERS: usize = 1_000;
const MAX_AUTHOR_CHARACTERS: usize = 500;
const MAX_EXCERPT_CHARACTERS: usize = 500;

static SELECTOR_BODY: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("body").expect("valid body selector"));
static SELECTOR_URL_ATTRS: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse("[href], [cite], [src]").expect("valid URL attribute selector")
});
static SELECTOR_HEADINGS: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("h1, h2, h3, h4, h5, h6").expect("valid heading selector"));
static SELECTOR_CODE: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("pre, code").expect("valid code selector"));

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExtractedDocument {
    pub final_url: String,
    pub canonical_url: Option<String>,
    pub title: Option<String>,
    pub author: Option<String>,
    pub published_at: Option<i64>,
    pub excerpt: String,
    pub safe_html: String,
    pub plain_text: String,
    pub source_html: Vec<u8>,
    pub content_hash: String,
    pub quality: ExtractionQuality,
}

pub fn extract_document(
    final_url: &str,
    source_html: Vec<u8>,
) -> Result<ExtractedDocument, ContentError> {
    if source_html.len() > MAX_SOURCE_BYTES {
        return Err(ContentError::ResponseTooLarge);
    }
    let final_url = parse_document_url(final_url)?;
    let decoded = String::from_utf8_lossy(&source_html);
    let document = Html::parse_document(&decoded);

    let selected_container = select_content_container(&document);

    let (safe_html, plain_text, effective_container) =
        extract_reader_content(&document, selected_container, &final_url)?
            .ok_or(ContentError::EmptyContent)?;

    let metadata = extract_metadata(&document, effective_container, &final_url);
    let title = metadata
        .title
        .map(|value| truncate_chars(&value, MAX_TITLE_CHARACTERS));
    let author = metadata
        .author
        .map(|value| truncate_chars(&value, MAX_AUTHOR_CHARACTERS));
    let excerpt = truncate_chars(&metadata.excerpt, MAX_EXCERPT_CHARACTERS);
    let quality = assess_extraction_quality(&document, &safe_html, &plain_text);
    let content_hash = sha256_hex(safe_html.as_bytes());

    Ok(ExtractedDocument {
        final_url: final_url.to_string(),
        canonical_url: metadata.canonical_url,
        title,
        author,
        published_at: metadata.published_at,
        excerpt,
        safe_html,
        plain_text,
        source_html,
        content_hash,
        quality,
    })
}

fn parse_document_url(input: &str) -> Result<Url, ContentError> {
    if input.len() > MAX_URL_BYTES {
        return Err(ContentError::InvalidUrl);
    }
    let mut url = Url::parse(input).map_err(|_| ContentError::InvalidUrl)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(ContentError::UnsupportedScheme);
    }
    if has_userinfo(&url) {
        return Err(ContentError::UserInfoNotAllowed);
    }
    if url.host().is_none() {
        return Err(ContentError::MissingHost);
    }
    url.set_fragment(None);
    Ok(url)
}

fn extract_reader_content<'a>(
    document: &'a Html,
    selected: Option<ElementRef<'a>>,
    base_url: &Url,
) -> Result<Option<(String, String, Option<ElementRef<'a>>)>, ContentError> {
    if let Some(element) = selected
        && let Some((safe_html, plain_text)) = sanitize_candidate(element, base_url)?
    {
        return Ok(Some((safe_html, plain_text, Some(element))));
    }

    let Some(body) = document.select(&SELECTOR_BODY).next() else {
        return Ok(None);
    };
    if selected.is_some_and(|el| el.id() == body.id()) {
        return Ok(None);
    }
    Ok(sanitize_candidate(body, base_url)?
        .map(|(safe_html, plain_text)| (safe_html, plain_text, Some(body))))
}

fn sanitize_candidate(
    element: ElementRef<'_>,
    base_url: &Url,
) -> Result<Option<(String, String)>, ContentError> {
    let candidate_html = element.inner_html();
    if candidate_html.len() > MAX_READER_BYTES {
        return Err(ContentError::ResponseTooLarge);
    }
    let remaining_growth = MAX_READER_BYTES - candidate_html.len();
    if relative_url_growth(element, base_url, remaining_growth).is_none() {
        return Err(ContentError::ResponseTooLarge);
    }

    let normalized_html = normalize_reader_markup(&candidate_html, base_url);
    if normalized_html.len() > MAX_READER_BYTES {
        return Err(ContentError::ResponseTooLarge);
    }
    let safe_html = sanitize_html(&normalized_html, base_url);
    if safe_html.len() > MAX_READER_BYTES {
        return Err(ContentError::ResponseTooLarge);
    }
    let plain_text = html_to_plain_text(&safe_html);
    if plain_text.len() > MAX_READER_BYTES {
        return Err(ContentError::ResponseTooLarge);
    }
    Ok((!plain_text.is_empty()).then_some((safe_html, plain_text)))
}

fn relative_url_growth(
    element: ElementRef<'_>,
    base_url: &Url,
    max_growth: usize,
) -> Option<usize> {
    let values = element
        .select(&SELECTOR_URL_ATTRS)
        .flat_map(|element| {
            [
                element.attr("href"),
                element.attr("cite"),
                element.attr("src"),
            ]
        })
        .flatten();
    bounded_relative_url_growth(values, base_url, max_growth)
}

fn bounded_relative_url_growth<'a>(
    values: impl IntoIterator<Item = &'a str>,
    base_url: &Url,
    max_growth: usize,
) -> Option<usize> {
    let mut growth = 0_usize;
    for value in values {
        let Ok(resolved) = base_url.join(value) else {
            continue;
        };
        let delta = resolved.as_str().len().saturating_sub(value.len());
        growth = growth.checked_add(delta)?;
        if growth > max_growth {
            return None;
        }
    }
    Some(growth)
}

fn normalize_reader_markup(input: &str, base_url: &Url) -> String {
    let mut fragment = Html::parse_fragment(input);
    // Prune boilerplate while class/id/role/hidden attributes are still intact before ammonia strips them.
    prune_boilerplate_blocks(&mut fragment);

    let anchor_markers: Vec<_> = fragment
        .select(&SELECTOR_HEADINGS)
        .filter(|heading| is_heading_anchor_marker(*heading, base_url))
        .map(|heading| heading.id())
        .collect();
    for id in anchor_markers {
        fragment
            .tree
            .get_mut(id)
            .expect("existing heading node")
            .detach();
    }
    let languages: Vec<_> = fragment
        .select(&SELECTOR_CODE)
        .filter_map(|element| {
            let language = std::iter::once(element)
                .chain(element.ancestors().take(3).filter_map(ElementRef::wrap))
                .find_map(code_language)?;
            Some((element.id(), language))
        })
        .collect();
    for (id, language) in languages {
        let mut node = fragment.tree.get_mut(id).expect("existing code node");
        if let scraper::Node::Element(element) = node.value() {
            let mut name = element.name.clone();
            name.ns = Default::default();
            name.prefix = None;
            name.local = "data-language".into();
            element
                .attrs
                .retain(|(key, _)| key.local.as_str() != "data-language");
            element.attrs.push((name, language.into()));
        }
    }
    fragment.root_element().inner_html()
}

fn is_heading_anchor_marker(heading: ElementRef<'_>, base_url: &Url) -> bool {
    if heading.text().collect::<String>().trim() != "#"
        || heading
            .ancestors()
            .filter_map(ElementRef::wrap)
            .any(|ancestor| matches!(ancestor.value().name(), "pre" | "code"))
    {
        return false;
    }
    let Some(anchor) = heading
        .parent()
        .and_then(ElementRef::wrap)
        .filter(|parent| parent.value().name() == "a")
    else {
        return false;
    };
    let Some(mut target) = anchor
        .attr("href")
        .and_then(|href| base_url.join(href).ok())
    else {
        return false;
    };
    if target.fragment().is_none_or(str::is_empty) {
        return false;
    }
    target.set_fragment(None);
    if target != *base_url {
        return false;
    }
    anchor
        .children()
        .filter_map(ElementRef::wrap)
        .any(|sibling| {
            let text = sibling.text().collect::<String>();
            sibling.id() != heading.id()
                && sibling.value().name() == heading.value().name()
                && !text.trim().is_empty()
                && text.trim() != "#"
        })
}

fn code_language(element: ElementRef<'_>) -> Option<String> {
    ["data-language", "data-lang"]
        .into_iter()
        .filter_map(|attribute| element.attr(attribute))
        .chain(
            element
                .attr("class")
                .into_iter()
                .flat_map(str::split_ascii_whitespace)
                .filter_map(|class| {
                    class
                        .strip_prefix("language-")
                        .or_else(|| class.strip_prefix("lang-"))
                        .or_else(|| class.strip_prefix("highlight-source-"))
                }),
        )
        .find_map(normalize_language)
}

fn normalize_language(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()
        && value.len() <= 32
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_+.#-".contains(&byte)))
    .then(|| value.to_ascii_lowercase())
}

fn sanitize_html(input: &str, base_url: &Url) -> String {
    let tags: HashSet<_> = [
        "a",
        "abbr",
        "address",
        "article",
        "aside",
        "b",
        "blockquote",
        "br",
        "caption",
        "cite",
        "code",
        "col",
        "colgroup",
        "dd",
        "del",
        "details",
        "dfn",
        "div",
        "dl",
        "dt",
        "em",
        "figcaption",
        "figure",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "i",
        "img",
        "ins",
        "kbd",
        "li",
        "main",
        "mark",
        "ol",
        "p",
        "pre",
        "q",
        "s",
        "samp",
        "section",
        "small",
        "span",
        "strong",
        "sub",
        "summary",
        "sup",
        "table",
        "tbody",
        "td",
        "tfoot",
        "th",
        "thead",
        "time",
        "tr",
        "u",
        "ul",
        "var",
        "wbr",
    ]
    .into_iter()
    .collect();
    let clean_content_tags: HashSet<_> = [
        "audio", "button", "canvas", "dialog", "embed", "footer", "form", "iframe", "input", "nav",
        "noscript", "object", "option", "script", "select", "style", "svg", "template", "textarea",
        "video",
    ]
    .into_iter()
    .collect();
    let tag_attributes: HashMap<_, HashSet<_>> = [
        ("a", ["href", "title"].into_iter().collect()),
        ("abbr", ["title"].into_iter().collect()),
        ("pre", ["data-language"].into_iter().collect()),
        ("code", ["data-language"].into_iter().collect()),
        ("blockquote", ["cite"].into_iter().collect()),
        ("del", ["cite", "datetime"].into_iter().collect()),
        ("details", ["open"].into_iter().collect()),
        ("ins", ["cite", "datetime"].into_iter().collect()),
        (
            "img",
            ["alt", "height", "src", "title", "width"]
                .into_iter()
                .collect(),
        ),
        ("ol", ["start"].into_iter().collect()),
        ("q", ["cite"].into_iter().collect()),
        ("td", ["colspan", "rowspan"].into_iter().collect()),
        ("th", ["colspan", "rowspan"].into_iter().collect()),
        ("time", ["datetime"].into_iter().collect()),
    ]
    .into_iter()
    .collect();
    let url_schemes: HashSet<_> = ["http", "https", "mailto"].into_iter().collect();
    let attribute_base_url = base_url.clone();

    let mut builder = Builder::new();
    builder
        .tags(tags)
        .clean_content_tags(clean_content_tags)
        .tag_attributes(tag_attributes)
        .generic_attributes(["dir", "lang"].into_iter().collect())
        .url_schemes(url_schemes)
        .set_tag_attribute_value("img", "loading", "lazy")
        .set_tag_attribute_value("img", "decoding", "async")
        .set_tag_attribute_value("img", "referrerpolicy", "no-referrer")
        .attribute_filter(move |_element, attribute, value| {
            if attribute == "data-language" {
                return normalize_language(value).map(Into::into);
            }
            if matches!(attribute, "href" | "cite" | "src") {
                let Ok(url) = attribute_base_url.join(value) else {
                    return None;
                };
                if has_userinfo(&url)
                    || (attribute == "src" && !matches!(url.scheme(), "http" | "https"))
                {
                    return None;
                }
            }
            Some(value.into())
        })
        .url_relative(UrlRelative::RewriteWithBase(base_url.clone()))
        .link_rel(Some("noopener noreferrer"));
    builder.clean(input).to_string()
}

fn html_to_plain_text(html: &str) -> String {
    let fragment = Html::parse_fragment(html);
    collapse_whitespace(&fragment.root_element().text().collect::<Vec<_>>().join(" "))
}

fn truncate_chars(value: &str, max_characters: usize) -> String {
    value.chars().take(max_characters).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::metadata::parse_published_at;

    #[test]
    fn removes_decorative_heading_markers_without_removing_meaningful_hashes() {
        let source = br##"<article>
          <a href="#map"><h2 id="map">Normal map</h2><h2 class="hash" data-pagefind-ignore arialabel="Anchor">#</h2></a>
          <a href="https://example.com/article#lookup"><h3>Lookup</h3><h3>#</h3></a>
          <h2>#</h2><h3>C#</h3>
          <h2><a href="#symbol">#</a></h2>
          <a href="https://other.example/article#symbol"><h2>Symbol</h2><h2>#</h2></a>
          <pre><code><a href="#code"><h2>Code</h2><h2>#</h2></a></code></pre>
        </article>"##.to_vec();
        let extracted = extract_document("https://example.com/article", source).unwrap();
        let html = Html::parse_fragment(&extracted.safe_html);
        let selector = Selector::parse("h2, h3").unwrap();
        let headings: Vec<_> = html
            .select(&selector)
            .map(|heading| heading.text().collect::<String>())
            .collect();
        assert_eq!(
            headings,
            [
                "Normal map",
                "Lookup",
                "#",
                "C#",
                "#",
                "Symbol",
                "#",
                "Code",
                "#"
            ]
        );
    }

    #[test]
    fn preserves_code_languages_without_source_styles_or_unsafe_attributes() {
        let source = br#"<article>
          <pre class="remote"><code class="language-Python token" onclick="bad()">print(&quot;hello&quot;)
  pass</code></pre>
          <pre data-lang="JS"><code>const x = 1;</code></pre>
          <div class="highlight-source-rust"><pre>fn main() {}</pre></div>
          <pre><code class="lang-c++">int x;</code></pre>
          <pre data-language="bad language" style="color:red">unknown</pre>
          <p data-language="python">Body</p>
        </article>"#.to_vec();
        let extracted = extract_document("https://example.com/code", source).unwrap();
        let html = Html::parse_fragment(&extracted.safe_html);
        let selector = Selector::parse("pre").unwrap();
        let blocks: Vec<_> = html.select(&selector).collect();
        assert_eq!(
            blocks[0]
                .select(&Selector::parse("code").unwrap())
                .next()
                .unwrap()
                .attr("data-language"),
            Some("python")
        );
        assert_eq!(
            blocks[0].text().collect::<String>(),
            "print(\"hello\")\n  pass"
        );
        assert_eq!(blocks[1].attr("data-language"), Some("js"));
        assert_eq!(blocks[2].attr("data-language"), Some("rust"));
        assert_eq!(
            blocks[3]
                .select(&Selector::parse("code").unwrap())
                .next()
                .unwrap()
                .attr("data-language"),
            Some("c++")
        );
        assert_eq!(blocks[4].attr("data-language"), None);
        for forbidden in [
            "class=",
            "style=",
            "onclick=",
            "data-lang=",
            "<p data-language",
        ] {
            assert!(!extracted.safe_html.contains(forbidden), "{forbidden}");
        }
    }

    #[test]
    fn extracts_chinese_article_and_metadata() {
        let source = r#"
            <!doctype html>
            <html>
              <head>
                <title>  一篇安静的文章  </title>
                <meta name="author" content=" 林 风 ">
                <meta property="article:published_time" content="2026-08-24T02:03:04+08:00">
                <meta name="description" content="这是文章摘要。">
              </head>
              <body>
                <nav>首页 归档</nav>
                <main><article><h1>一篇安静的文章</h1><p>清晨的风穿过树叶，桌上的书翻到新的一页。</p><p>这里是第二段正文。</p></article></main>
              </body>
            </html>
        "#
        .as_bytes()
        .to_vec();

        let extracted = extract_document("https://example.com/read/1#comments", source.clone())
            .expect("document extracts");

        assert_eq!(extracted.final_url, "https://example.com/read/1");
        assert_eq!(extracted.title.as_deref(), Some("一篇安静的文章"));
        assert_eq!(extracted.author.as_deref(), Some("林 风"));
        assert_eq!(extracted.published_at, Some(1_787_508_184_000));
        assert_eq!(extracted.excerpt, "这是文章摘要。");
        assert!(extracted.plain_text.contains("清晨的风穿过树叶"));
        assert!(!extracted.plain_text.contains("首页 归档"));
        assert_eq!(extracted.source_html, source);
        assert_eq!(
            extracted.content_hash,
            sha256_hex(extracted.safe_html.as_bytes())
        );
    }

    #[test]
    fn sanitizes_malicious_markup_with_explicit_link_policy() {
        let source = br#"
            <main id="reader" class="content" style="color:red" onclick="steal()">
              <script>alert(document.cookie)</script>
              <style>body { display: none }</style>
              <form><input name="secret"><p>Form content</p></form>
              <iframe src="https://evil.example/"><p>Frame content</p></iframe>
              <nav>Navigation trap</nav>
              <p id="copy" class="lead" style="font-size:999px">Safe copy</p>
              <a href="javascript:alert(1)" target="_blank" onclick="steal()">Bad link</a>
              <a href="https://trusted.example@evil.example/read">Deceptive link</a>
              <a href="/next" rel="opener" style="color:red">Good link</a>
              <img src="/media/hero.jpg" onerror="steal()" alt="Article illustration" width="1200" height="800">
              <img src="data:image/png;base64,tracking" alt="Embedded tracker">
              <svg><script>alert(1)</script></svg>
            </main>
        "#
        .to_vec();

        let extracted = extract_document("https://example.com/articles/one", source)
            .expect("document extracts");

        for forbidden in [
            "<script",
            "<style",
            "<form",
            "<iframe",
            "<nav",
            "<svg",
            "onclick",
            "javascript:",
            "trusted.example@evil.example",
            "target=",
            "style=",
            "class=",
            "id=",
            "Form content",
            "Frame content",
            "Navigation trap",
        ] {
            assert!(
                !extracted.safe_html.contains(forbidden),
                "found {forbidden}"
            );
        }
        assert!(
            extracted
                .safe_html
                .contains("href=\"https://example.com/next\"")
        );
        assert!(extracted.safe_html.contains("rel=\"noopener noreferrer\""));
        assert!(
            extracted
                .safe_html
                .contains("src=\"https://example.com/media/hero.jpg\"")
        );
        assert!(extracted.safe_html.contains("alt=\"Article illustration\""));
        assert!(extracted.safe_html.contains("loading=\"lazy\""));
        assert!(extracted.safe_html.contains("decoding=\"async\""));
        assert!(
            extracted
                .safe_html
                .contains("referrerpolicy=\"no-referrer\"")
        );
        assert!(!extracted.safe_html.contains("data:image"));
        assert!(!extracted.safe_html.contains("onerror"));
        assert!(extracted.plain_text.contains("Safe copy"));
    }

    #[test]
    fn preserves_safe_article_semantics_and_layout_attributes() {
        let base_url = Url::parse("https://example.com/articles/one").expect("valid URL");
        let safe_html = sanitize_html(
            r#"
                <article lang="zh-CN" dir="ltr">
                  <header><address>By Ada</address></header>
                  <section>
                    <aside><abbr title="Application programming interface">API</abbr></aside>
                    <dl><dt>Term</dt><dd>Definition</dd></dl>
                    <details open><summary>Notes</summary><mark>Important</mark></details>
                    <ol start="3"><li><kbd>Ctrl</kbd> <samp>Output</samp> <var>value</var></li></ol>
                    <blockquote cite="/sources/original"><q cite="/sources/quote">Quoted</q></blockquote>
                    <table>
                      <caption>Results</caption>
                      <colgroup><col></colgroup>
                      <tbody><tr><th colspan="2">Heading</th><td rowspan="2">Value</td></tr></tbody>
                    </table>
                    <p><small>Small</small> <s>Old</s> <u>Underlined</u> <ins>New</ins><wbr></p>
                  </section>
                </article>
            "#,
            &base_url,
        );

        for fragment in [
            "<article lang=\"zh-CN\" dir=\"ltr\">",
            "<header><address>By Ada</address></header>",
            "<aside><abbr title=\"Application programming interface\">API</abbr></aside>",
            "<dl><dt>Term</dt><dd>Definition</dd></dl>",
            "<details open=\"\"><summary>Notes</summary><mark>Important</mark></details>",
            "<ol start=\"3\">",
            "<kbd>Ctrl</kbd>",
            "<samp>Output</samp>",
            "<var>value</var>",
            "<caption>Results</caption>",
            "<colgroup><col></colgroup>",
            "<th colspan=\"2\">Heading</th>",
            "<td rowspan=\"2\">Value</td>",
            "<small>Small</small>",
            "<s>Old</s>",
            "<u>Underlined</u>",
            "<ins>New</ins>",
            "<wbr>",
        ] {
            assert!(
                safe_html.contains(fragment),
                "missing {fragment} in {safe_html}"
            );
        }
        assert!(safe_html.contains("cite=\"https://example.com/sources/original\""));
        assert!(safe_html.contains("cite=\"https://example.com/sources/quote\""));
    }

    #[test]
    fn accepts_only_safe_same_host_canonical_url() {
        let cases = [
            ("/canonical#section", Some("https://example.com/canonical")),
            (
                "https://example.com:443/canonical",
                Some("https://example.com/canonical"),
            ),
            ("https://other.example/canonical", None),
            ("https://user@example.com/canonical", None),
            ("javascript:alert(1)", None),
        ];

        for (canonical, expected) in cases {
            let source = format!(
                "<html><head><link rel=\"alternate CANONICAL\" href=\"{canonical}\"></head><body><article><p>Body</p></article></body></html>"
            )
            .into_bytes();
            let extracted =
                extract_document("https://example.com/story", source).expect("document extracts");
            assert_eq!(extracted.canonical_url.as_deref(), expected, "{canonical}");
        }
    }

    #[test]
    fn leaves_excerpt_empty_without_description_metadata() {
        let extracted = extract_document(
            "https://example.com/story",
            "<article><p>The article body is not an excerpt.</p></article>"
                .as_bytes()
                .to_vec(),
        )
        .expect("document extracts");

        assert!(extracted.excerpt.is_empty());
    }

    #[test]
    fn does_not_prefer_tiny_article_over_substantial_main_content() {
        let extracted = extract_document(
            "https://example.com/story",
            br#"
                <article><p>Promo</p></article>
                <main><p>This is the substantial reader content with enough text to outrank a tiny article teaser.</p></main>
            "#
            .to_vec(),
        )
        .expect("document extracts");

        assert!(extracted.plain_text.contains("substantial reader content"));
        assert!(!extracted.plain_text.contains("Promo"));
    }

    #[test]
    fn rejects_reader_output_that_relative_links_would_expand_past_blob_limit() {
        let base_url = format!("https://example.com/{}/", "a".repeat(8_000));
        let links = "<a href=\"next\">Read</a>".repeat(1_100);
        let source = format!("<main>{links}</main>").into_bytes();

        assert_eq!(
            extract_document(&base_url, source),
            Err(ContentError::ResponseTooLarge)
        );
    }

    #[test]
    fn stops_relative_url_growth_scan_when_budget_is_exceeded() {
        let base_url = Url::parse("https://example.com/a/long/base/").expect("valid base URL");
        let values = std::iter::once("next").chain(std::iter::once_with(|| {
            panic!("relative URL scan continued after exceeding its budget")
        }));

        assert_eq!(bounded_relative_url_growth(values, &base_url, 0), None);
    }

    #[test]
    fn bounds_empty_nested_candidates_before_scoring_them() {
        let depth = 2_000;
        let source = format!(
            "{}{}<main><p>Bounded candidate scan.</p></main>",
            "<article>".repeat(depth),
            "</article>".repeat(depth)
        )
        .into_bytes();

        let extracted = extract_document("https://example.com/story", source)
            .expect("bounded candidate document extracts");

        assert_eq!(extracted.plain_text, "Bounded candidate scan.");
    }

    #[test]
    fn bounds_empty_nested_author_candidates_before_reading_text() {
        let depth = 2_000;
        let source = format!(
            "{}{}<span itemprop=\"author\">Ignored author</span><main><p>Reader body.</p></main>",
            "<span itemprop=\"author\">".repeat(depth),
            "</span>".repeat(depth)
        )
        .into_bytes();

        let extracted = extract_document("https://example.com/story", source)
            .expect("bounded author candidate document extracts");

        assert_eq!(extracted.author, None);
        assert_eq!(extracted.plain_text, "Reader body.");
    }

    #[test]
    fn ignores_unparseable_published_date() {
        let extracted = extract_document(
            "https://example.com/story",
            br#"<meta property="article:published_time" content="sometime soon"><article><p>Body</p></article>"#.to_vec(),
        )
        .expect("document extracts");

        assert_eq!(extracted.published_at, None);
    }

    #[test]
    fn reads_article_json_ld_instead_of_embedded_model_update_time() {
        let extracted = extract_document(
            "https://huggingface.co/blog/grpo-with-trl-ifstruct",
            br#"<script type="application/ld+json">{
              "@type": "Article",
              "url": "https://huggingface.co/blog/grpo-with-trl-ifstruct",
              "datePublished": "2026-09-03T00:00:00.742Z"
            }</script>
            <article><p>Fine-tuning a model.</p>
              <div><span>Updated</span><time datetime="2026-08-05T17:01:13">A month ago</time></div>
            </article>"#
                .to_vec(),
        )
        .expect("document extracts");

        assert_eq!(
            extracted.published_at,
            parse_published_at("2026-09-03T00:00:00.742Z")
        );
    }

    #[test]
    fn leaves_publication_unknown_without_an_explicit_publication_date() {
        let extracted = extract_document(
            "https://example.com/story",
            br#"<meta name="date" content="2026-08-06">
            <script type="application/ld+json">{"@type":"Article",
              "dateCreated":"2026-08-06","dateModified":"2026-08-07"
            }</script>
            <script type="application/ld+json">{"@type":"Article",
              "url":"https://example.com/other","datePublished":"2026-08-08"
            }</script>
            <article><header><time datetime="2026-08-09">Updated</time></header>
              <time datetime="2026-08-10">Event date</time>
              <p>Article body.</p>
            </article>"#
                .to_vec(),
        )
        .expect("document extracts");

        assert_eq!(extracted.published_at, None);
    }

    #[test]
    fn rejects_empty_reader_content() {
        assert_eq!(
            extract_document(
                "https://example.com/empty",
                b"<main><script>alert(1)</script><nav>Only navigation</nav></main>".to_vec(),
            ),
            Err(ContentError::EmptyContent)
        );
    }

    #[test]
    fn ignores_script_bloat_and_finds_non_semantic_prose_container() {
        let huge_script = format!("window.__DATA__ = \"{}\";", "x".repeat(4_000));
        let source = format!(
            r#"
            <html><body>
              <div id="content">
                <script>{huge_script}</script>
                <a href="/a">Category A</a> <a href="/b">Category B</a>
                <a href="/c">Category C</a> <a href="/d">Category D</a>
              </div>
              <div class="x9a2-wrapper">
                <div class="x9b1-rail">
                  <a href="/1">Popular link one</a>
                  <a href="/2">Popular link two</a>
                  <a href="/3">Popular link three</a>
                  <a href="/4">Popular link four</a>
                </div>
                <div class="x9c3-post">
                  <h1>Understanding Page Caches</h1>
                  <p>Modern operating systems keep recently accessed disk blocks in memory so repeated reads finish quickly without hitting storage.</p>
                  <p>When workloads exceed available RAM, eviction policies balance recency against frequency to avoid cache thrashing under scans.</p>
                </div>
              </div>
            </body></html>
            "#
        )
        .into_bytes();

        let extracted =
            extract_document("https://example.com/caches", source).expect("document extracts");

        assert!(extracted.plain_text.contains("Understanding Page Caches"));
        assert!(
            extracted
                .plain_text
                .contains("eviction policies balance recency")
        );
        assert!(!extracted.plain_text.contains("Category A"));
        assert!(!extracted.plain_text.contains("Popular link one"));
        assert!(extracted.quality.is_article);
    }

    #[test]
    fn prunes_boilerplate_blocks_with_window_context_while_preserving_rich_html() {
        let source = br#"
            <html><body>
              <article>
                <div class="breadcrumb"><a href="/">Home</a> / <a href="/eng">Engineering</a></div>
                <h1>Deep Dive Into B-Trees</h1>
                <p>Database engines rely on balanced B-trees to keep point lookups and range scans predictable even when datasets grow far beyond memory.</p>
                <p>For example:</p>
                <pre><code class="language-rust">fn lookup(key: u64) -> Option<u64> { Some(key) }</code></pre>
                <p>Key references used in this benchmark:</p>
                <ul>
                  <li><a href="https://example.com/rfc1">Storage Engine Spec</a></li>
                  <li><a href="https://example.com/rfc2">Page Layout Guide</a></li>
                </ul>
                <div class="newsletter-box">
                  <p>Subscribe to our weekly digest for more engineering notes.</p>
                  <a href="/subscribe">Subscribe now</a>
                </div>
                <div class="p-4">
                  <a href="/share/x">Share</a>
                  <a href="/share/hn">Hacker News</a>
                  <a href="/share/copy">Copy link</a>
                </div>
                <p>Benchmarking page splits under sequential and random inserts highlights why fill factor tuning matters for write-heavy tables.</p>
                <h2>Related Articles</h2>
                <ul>
                  <li><a href="/other-1">Another Post One</a></li>
                  <li><a href="/other-2">Another Post Two</a></li>
                </ul>
                <section class="comments">
                  <p>First! Great article, thanks for sharing this detailed breakdown.</p>
                </section>
              </article>
            </body></html>
        "#
        .to_vec();

        let extracted =
            extract_document("https://example.com/btrees", source).expect("document extracts");

        assert!(extracted.plain_text.contains("Deep Dive Into B-Trees"));
        assert!(extracted.plain_text.contains("For example:"));
        assert!(extracted.safe_html.contains("data-language=\"rust\""));
        assert!(extracted.plain_text.contains("Storage Engine Spec"));
        assert!(extracted.plain_text.contains("fill factor tuning matters"));

        for noise in [
            "Engineering",
            "Subscribe to our weekly digest",
            "Hacker News",
            "Related Articles",
            "Another Post One",
            "First! Great article",
        ] {
            assert!(
                !extracted.plain_text.contains(noise),
                "unexpected boilerplate remained: {noise}"
            );
        }
    }

    #[test]
    fn ranks_titles_and_strips_site_suffix_without_breaking_hyphenated_titles() {
        let source = br#"
            <html>
              <head>
                <meta property="og:site_name" content="Acme Engineering">
                <meta property="og:title" content="Why We Batched Writes | Acme Engineering">
                <title>Why We Batched Writes - Acme Engineering</title>
              </head>
              <body>
                <header><h1>Acme Engineering</h1></header>
                <article>
                  <h1>Why We Batched Writes</h1>
                  <p>Batching disk flushes reduced tail latency across every storage shard in production.</p>
                </article>
              </body>
            </html>
        "#
        .to_vec();

        let extracted =
            extract_document("https://acme.example/writes", source).expect("document extracts");
        assert_eq!(extracted.title.as_deref(), Some("Why We Batched Writes"));

        let hyphenated = br#"
            <html>
              <head>
                <title>Memory Ordering - Part 2</title>
              </head>
              <body>
                <article>
                  <h1>Memory Ordering - Part 2</h1>
                  <p>Acquire and release fences establish happens-before relationships between threads.</p>
                </article>
              </body>
            </html>
        "#
        .to_vec();

        let extracted_hyphen =
            extract_document("https://systems.example/mem", hyphenated).expect("document extracts");
        assert_eq!(
            extracted_hyphen.title.as_deref(),
            Some("Memory Ordering - Part 2")
        );
    }

    #[test]
    fn gates_and_ranks_authors_from_json_ld_and_bylines_while_rejecting_urls_and_noise() {
        let with_json_ld = br#"
            <html>
              <head>
                <meta property="article:author" content="https://www.facebook.com/acme">
                <script type="application/ld+json">{
                  "@type": "Article",
                  "url": "https://example.com/post",
                  "author": [
                    {"@type": "Person", "name": "Dr. J. K. Doe"},
                    {"@type": "Person", "name": "Lin Feng"}
                  ]
                }</script>
              </head>
              <body><article><p>Substantial technical article text for verification.</p></article></body>
            </html>
        "#
        .to_vec();

        let extracted =
            extract_document("https://example.com/post", with_json_ld).expect("document extracts");
        assert_eq!(extracted.author.as_deref(), Some("Dr. J. K. Doe, Lin Feng"));

        let with_byline = r#"
            <html><body>
              <article>
                <header>
                  <h1>Release Notes</h1>
                  <div class="byline">By Jane Smith · Aug 24, 2026 · 5 min read</div>
                </header>
                <p>This release focuses on parser speed and memory reductions across the board.</p>
              </article>
            </body></html>
        "#
        .as_bytes()
        .to_vec();

        let extracted_byline =
            extract_document("https://example.com/notes", with_byline).expect("document extracts");
        assert_eq!(extracted_byline.author.as_deref(), Some("Jane Smith"));

        let noise_only = br#"
            <html>
              <head><meta name="author" content="admin"></head>
              <body><article><p>Unattributed company announcement text.</p></article></body>
            </html>
        "#
        .to_vec();

        let extracted_noise =
            extract_document("https://example.com/anon", noise_only).expect("document extracts");
        assert_eq!(extracted_noise.author, None);
    }

    #[test]
    fn extracts_contextual_header_publication_date_while_skipping_updated_times() {
        let source = br#"
            <html><body>
              <article>
                <header>
                  <h1>Rust Async Internals</h1>
                  <div class="post-meta">
                    <time datetime="2026-08-24">Aug 24, 2026</time>
                    <span>Updated <time datetime="2026-09-01">Sep 1, 2026</time></span>
                  </div>
                </header>
                <p>Executors poll futures whenever their registered waker signals readiness.</p>
              </article>
            </body></html>
        "#
        .to_vec();

        let extracted =
            extract_document("https://example.com/async", source).expect("document extracts");
        assert_eq!(extracted.published_at, parse_published_at("2026-08-24"));
        assert_eq!(
            parse_published_at("2026-08-24T02:03:04+0800"),
            parse_published_at("2026-08-24T02:03:04+08:00")
        );
        assert_eq!(
            parse_published_at("2026年8月24日"),
            parse_published_at("2026-08-24")
        );
    }

    #[test]
    fn detects_block_walls_and_link_heavy_non_articles_in_extraction_quality() {
        let block_wall = br#"
            <html><body>
              <main>
                <h1>Attention Required</h1>
                <p>Please enable JavaScript and verify you are human before continuing to this page.</p>
              </main>
            </body></html>
        "#
        .to_vec();

        let wall_doc =
            extract_document("https://example.com/blocked", block_wall).expect("document extracts");
        assert!(wall_doc.quality.block_wall_detected);
        assert!(!wall_doc.quality.is_article);

        let index_page = br#"
            <html><body>
              <main>
                <p><a href="/1">First Story Title</a> <a href="/2">Second Story Title</a>
                   <a href="/3">Third Story Title</a> <a href="/4">Fourth Story Title</a>
                   <a href="/5">Fifth Story Title</a> <a href="/6">Sixth Story Title</a></p>
              </main>
            </body></html>
        "#
        .to_vec();

        let index_doc =
            extract_document("https://example.com/index", index_page).expect("document extracts");
        assert!(!index_doc.quality.is_article);
        assert!(index_doc.quality.link_density_pct >= 80);
    }
}
