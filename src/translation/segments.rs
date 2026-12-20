use scraper::{ElementRef, Html, Node};
use url::Url;

const PLACEHOLDER_OPEN: char = '⟦';
const PLACEHOLDER_CLOSE: char = '⟧';

#[derive(Clone, Debug)]
pub struct Segment {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub codes: Vec<String>,
    pub section: String,
}

pub(crate) fn prepare(html: &str, plain: &str) -> (String, Vec<Segment>) {
    if html.trim().is_empty() {
        let source = if plain.trim().is_empty() { html } else { plain };
        return prepare_plain(source);
    }
    let document = Html::parse_fragment(html);
    let root = document.root_element();
    if !root.children().any(|child| child.value().is_element()) {
        let source = if plain.trim().is_empty() { html } else { plain };
        return prepare_plain(source);
    }
    // Do not recurse into arbitrary nesting from captured pages.
    if too_deep(root, 96) {
        return (html.to_owned(), Vec::new());
    }
    let mut extractor = Extractor::default();
    extractor.process_children(root);
    (extractor.html, extractor.segments)
}

pub fn split(text: &str, limit: usize) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    if limit == 0 {
        return vec![text.to_owned()];
    }
    let mut chunks = Vec::new();
    let mut cursor = 0;
    while cursor < text.len() {
        let remaining = &text[cursor..];
        let mut window_end = 0;
        let mut window_characters = 0;
        for (byte_index, character) in remaining.char_indices() {
            if window_characters == limit {
                break;
            }
            window_characters += 1;
            window_end = byte_index + character.len_utf8();
        }
        if window_characters < limit || window_end == remaining.len() {
            chunks.push(remaining.to_owned());
            break;
        }
        let window_end = adjust_placeholder_boundary(remaining, window_end);
        let window = &remaining[..window_end];
        let split_at = best_split(window).unwrap_or(window_end);
        chunks.push(remaining[..split_at].to_owned());
        cursor += split_at;
    }
    chunks
}

pub fn valid_placeholders(source: &str, output: &str) -> bool {
    let mut source_tokens = placeholder_tokens(source);
    let mut output_tokens = placeholder_tokens(output);
    source_tokens.sort_unstable();
    output_tokens.sort_unstable();
    source_tokens == output_tokens
}

#[derive(Default)]
struct Extractor {
    html: String,
    segments: Vec<Segment>,
    section_h2: Option<String>,
    section_h3: Option<String>,
}

impl Extractor {
    fn current_section(&self) -> String {
        self.section_h3
            .clone()
            .or_else(|| self.section_h2.clone())
            .unwrap_or_default()
    }

    fn push_segment(
        &mut self,
        kind: &str,
        text: String,
        codes: Vec<String>,
        section: String,
    ) -> String {
        let id = format!("s{}", self.segments.len());
        self.segments.push(Segment {
            id: id.clone(),
            kind: kind.to_owned(),
            text,
            codes,
            section,
        });
        id
    }

    fn process_element(&mut self, element: ElementRef<'_>) {
        let tag = element.value().name();
        if is_non_content_subtree(tag) || tag == "code" {
            self.write_plain_element(element);
            return;
        }
        match tag {
            "h1" => self.process_heading(element, 1),
            "h2" => self.process_heading(element, 2),
            "h3" => self.process_heading(element, 3),
            "h4" => self.process_heading(element, 4),
            "h5" => self.process_heading(element, 5),
            "h6" => self.process_heading(element, 6),
            "p" | "figcaption" | "li" | "blockquote" | "dd" | "dt" | "summary" | "address" => {
                self.process_inline_block(element)
            }
            _ if is_block_container(tag) => self.process_container(element),
            _ => self.write_element(element, None),
        }
    }

    fn process_heading(&mut self, element: ElementRef<'_>, level: u8) {
        let content = inline_content(element);
        let section = match level {
            1 | 2 => String::new(),
            3 => self.section_h2.clone().unwrap_or_default(),
            _ => self.current_section(),
        };
        let title = normalize_section_title(&strip_formatting_tags(&resolve_placeholders(
            &content.text,
            &content.codes,
        )));
        let segment_id = if is_translatable(&content.text) {
            Some(self.push_segment("heading", content.text, content.codes, section))
        } else {
            None
        };
        self.write_element(element, segment_id.as_deref());
        match level {
            1 => {
                self.section_h2 = None;
                self.section_h3 = None;
            }
            2 => {
                self.section_h2 = (!title.is_empty()).then_some(title);
                self.section_h3 = None;
            }
            3 => {
                self.section_h3 = (!title.is_empty()).then_some(title);
            }
            _ => {}
        }
    }

    fn process_inline_block(&mut self, element: ElementRef<'_>) {
        let content = inline_content(element);
        let segment_id = if is_translatable(&content.text) {
            let section = self.current_section();
            Some(self.push_segment("paragraph", content.text, content.codes, section))
        } else {
            None
        };
        self.write_element(element, segment_id.as_deref());
    }

    fn process_container(&mut self, element: ElementRef<'_>) {
        if has_block_child(element) {
            self.write_element(element, None);
        } else {
            self.process_inline_block(element);
        }
    }

    fn write_element(&mut self, element: ElementRef<'_>, segment_id: Option<&str>) {
        let tag = element.value().name();
        write_open_tag(&mut self.html, element, segment_id);
        if is_void_element(tag) {
            return;
        }
        self.process_children(element);
        self.html.push_str("</");
        self.html.push_str(tag);
        self.html.push('>');
    }

    fn write_plain_element(&mut self, element: ElementRef<'_>) {
        let tag = element.value().name();
        write_open_tag(&mut self.html, element, None);
        if is_void_element(tag) {
            return;
        }
        for child in element.children() {
            match child.value() {
                Node::Element(_) => {
                    if let Some(child_element) = ElementRef::wrap(child) {
                        self.write_plain_element(child_element);
                    }
                }
                Node::Text(text) => write_escaped_text(&mut self.html, text),
                _ => {}
            }
        }
        self.html.push_str("</");
        self.html.push_str(tag);
        self.html.push('>');
    }

    fn process_children(&mut self, element: ElementRef<'_>) {
        for child in element.children() {
            match child.value() {
                Node::Element(_) => {
                    if let Some(child_element) = ElementRef::wrap(child) {
                        self.process_element(child_element);
                    }
                }
                Node::Text(text) => write_escaped_text(&mut self.html, text),
                _ => {}
            }
        }
    }
}

#[derive(Default)]
struct InlineContent {
    text: String,
    codes: Vec<String>,
}

fn inline_content(element: ElementRef<'_>) -> InlineContent {
    let mut content = InlineContent::default();
    collect_inline_children(element, &mut content);
    content.text = finalize_inline_text(&content.text);
    content
}

fn collect_inline_children(element: ElementRef<'_>, content: &mut InlineContent) {
    for child in element.children() {
        match child.value() {
            Node::Element(_) => {
                if let Some(child_element) = ElementRef::wrap(child) {
                    collect_inline_element(child_element, content);
                }
            }
            Node::Text(text) => append_collapsed_text(text, &mut content.text),
            _ => {}
        }
    }
}

fn collect_inline_element(element: ElementRef<'_>, content: &mut InlineContent) {
    let tag = element.value().name();
    if is_block_element(tag) || is_non_content_subtree(tag) {
        return;
    }
    if tag == "br" {
        content.text.push('\n');
        return;
    }
    if tag == "code" {
        let index = content.codes.len();
        content.codes.push(element.text().collect());
        content.text.push(PLACEHOLDER_OPEN);
        content.text.push_str(&index.to_string());
        content.text.push(PLACEHOLDER_CLOSE);
        return;
    }
    match tag {
        "strong" | "b" => {
            content.text.push_str("<strong>");
            collect_inline_children(element, content);
            content.text.push_str("</strong>");
        }
        "em" | "i" => {
            content.text.push_str("<em>");
            collect_inline_children(element, content);
            content.text.push_str("</em>");
        }
        _ => collect_inline_children(element, content),
    }
}

fn strip_formatting_tags(text: &str) -> String {
    text.replace("<strong>", "")
        .replace("</strong>", "")
        .replace("<em>", "")
        .replace("</em>", "")
}

fn finalize_inline_text(raw: &str) -> String {
    let mut collapsed = String::with_capacity(raw.len());
    let mut previous_space = false;
    for character in raw.chars() {
        if character == ' ' {
            if previous_space {
                continue;
            }
            previous_space = true;
        } else {
            previous_space = false;
        }
        collapsed.push(character);
    }
    let lines: Vec<&str> = collapsed
        .split('\n')
        .map(|line| line.trim_matches(' '))
        .collect();
    let start = lines
        .iter()
        .position(|line| !line.is_empty())
        .unwrap_or(lines.len());
    let end = lines
        .iter()
        .rposition(|line| !line.is_empty())
        .map_or(start, |position| position + 1);
    lines[start..end].join("\n")
}

fn append_collapsed_text(input: &str, output: &mut String) {
    let mut in_whitespace = false;
    for character in input.chars() {
        if is_ascii_whitespace(character) {
            if !in_whitespace {
                output.push(' ');
                in_whitespace = true;
            }
        } else {
            output.push(character);
            in_whitespace = false;
        }
    }
}

fn is_ascii_whitespace(character: char) -> bool {
    matches!(character, ' ' | '\t' | '\n' | '\r' | '\u{000C}')
}

fn prepare_plain(plain: &str) -> (String, Vec<Segment>) {
    let mut html = String::new();
    let mut segments: Vec<Segment> = Vec::new();
    for paragraph in plain_paragraphs(plain) {
        let segment_id = if is_translatable(&paragraph) {
            let id = format!("s{}", segments.len());
            segments.push(Segment {
                id: id.clone(),
                kind: "paragraph".to_owned(),
                text: paragraph.clone(),
                codes: Vec::new(),
                section: String::new(),
            });
            Some(id)
        } else {
            None
        };
        html.push_str("<p");
        if let Some(id) = &segment_id {
            html.push_str(" data-segment-id=\"");
            html.push_str(id);
            html.push('"');
        }
        html.push('>');
        write_plain_paragraph_html(&mut html, &paragraph);
        html.push_str("</p>");
    }
    (html, segments)
}

fn plain_paragraphs(plain: &str) -> Vec<String> {
    let normalized = plain.replace("\r\n", "\n").replace('\r', "\n");
    let mut paragraphs = Vec::new();
    let mut current: Vec<&str> = Vec::new();
    for line in normalized.split('\n') {
        if line.trim().is_empty() {
            if !current.is_empty() {
                let paragraph = current.join("\n");
                let paragraph = paragraph.trim();
                if !paragraph.is_empty() {
                    paragraphs.push(paragraph.to_owned());
                }
                current.clear();
            }
        } else {
            current.push(line);
        }
    }
    if !current.is_empty() {
        let paragraph = current.join("\n");
        let paragraph = paragraph.trim();
        if !paragraph.is_empty() {
            paragraphs.push(paragraph.to_owned());
        }
    }
    paragraphs
}

fn write_plain_paragraph_html(output: &mut String, paragraph: &str) {
    for character in paragraph.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '\n' => output.push_str("<br>"),
            _ => output.push(character),
        }
    }
}

fn resolve_placeholders(text: &str, codes: &[String]) -> String {
    let mut output = String::with_capacity(text.len());
    let mut cursor = 0;
    while cursor < text.len() {
        let rest = &text[cursor..];
        if rest.starts_with(PLACEHOLDER_OPEN) {
            let after_open = cursor + PLACEHOLDER_OPEN.len_utf8();
            let mut digits_end = after_open;
            while digits_end < text.len() && text.as_bytes()[digits_end].is_ascii_digit() {
                digits_end += 1;
            }
            if digits_end > after_open
                && text[digits_end..].starts_with(PLACEHOLDER_CLOSE)
                && let Ok(index) = text[after_open..digits_end].parse::<usize>()
                && let Some(code) = codes.get(index)
            {
                output.push_str(code);
                cursor = digits_end + PLACEHOLDER_CLOSE.len_utf8();
                continue;
            }
        }
        if let Some(character) = rest.chars().next() {
            output.push(character);
            cursor += character.len_utf8();
        } else {
            break;
        }
    }
    output
}

fn normalize_section_title(title: &str) -> String {
    let mut output = String::with_capacity(title.len());
    let mut pending_space = false;
    for character in title.trim().chars() {
        if is_ascii_whitespace(character) {
            pending_space = !output.is_empty();
        } else {
            if pending_space {
                output.push(' ');
                pending_space = false;
            }
            output.push(character);
        }
    }
    output
}

fn is_translatable(text: &str) -> bool {
    let text = strip_formatting_tags(text);
    !text.trim().is_empty()
        && text
            .split_whitespace()
            .any(|token| !is_url_token(token) && contains_letter_outside_placeholders(token))
}

fn contains_letter_outside_placeholders(text: &str) -> bool {
    let mut remaining = text;
    while let Some(start) = remaining.find(PLACEHOLDER_OPEN) {
        if remaining[..start].chars().any(char::is_alphabetic) {
            return true;
        }
        let after_open = &remaining[start + PLACEHOLDER_OPEN.len_utf8()..];
        let digits = after_open
            .bytes()
            .take_while(|byte| byte.is_ascii_digit())
            .count();
        if digits > 0 && after_open[digits..].starts_with(PLACEHOLDER_CLOSE) {
            remaining = &after_open[digits + PLACEHOLDER_CLOSE.len_utf8()..];
        } else {
            remaining = after_open;
        }
    }
    remaining.chars().any(char::is_alphabetic)
}

fn is_url_token(token: &str) -> bool {
    let trimmed = token
        .trim_start_matches(|character: char| {
            matches!(
                character,
                '(' | '[' | '{' | '<' | '"' | '\'' | '“' | '‘' | '（' | '【' | '《' | '「' | '『'
            )
        })
        .trim_end_matches(|character: char| {
            matches!(
                character,
                '.' | ','
                    | ';'
                    | ':'
                    | '!'
                    | '?'
                    | ')'
                    | ']'
                    | '}'
                    | '>'
                    | '"'
                    | '\''
                    | '”'
                    | '’'
                    | '，'
                    | '。'
                    | '；'
                    | '：'
                    | '！'
                    | '？'
                    | '、'
                    | '）'
                    | '】'
                    | '》'
                    | '」'
                    | '』'
            )
        });
    let candidate = if trimmed
        .get(..4)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("www."))
    {
        format!("https://{trimmed}")
    } else {
        trimmed.to_owned()
    };
    let Ok(url) = Url::parse(&candidate) else {
        return false;
    };
    matches!(url.scheme(), "http" | "https") && url.host_str().is_some()
}

fn placeholder_tokens(text: &str) -> Vec<&str> {
    let mut tokens = Vec::new();
    let mut cursor = 0;
    while cursor < text.len() {
        let rest = &text[cursor..];
        if rest.starts_with(PLACEHOLDER_OPEN) {
            let start = cursor;
            let mut digits_end = cursor + PLACEHOLDER_OPEN.len_utf8();
            while digits_end < text.len() && text.as_bytes()[digits_end].is_ascii_digit() {
                digits_end += 1;
            }
            if digits_end > cursor + PLACEHOLDER_OPEN.len_utf8()
                && text[digits_end..].starts_with(PLACEHOLDER_CLOSE)
            {
                let end = digits_end + PLACEHOLDER_CLOSE.len_utf8();
                tokens.push(&text[start..end]);
                cursor = end;
                continue;
            }
        }
        cursor += rest.chars().next().map_or(1, char::len_utf8);
    }
    tokens
}

fn too_deep(element: ElementRef<'_>, remaining: usize) -> bool {
    remaining == 0
        || element
            .child_elements()
            .any(|child| too_deep(child, remaining - 1))
}

fn has_block_child(element: ElementRef<'_>) -> bool {
    element
        .children()
        .filter_map(ElementRef::wrap)
        .any(|child| is_block_element(child.value().name()))
}

fn write_open_tag(output: &mut String, element: ElementRef<'_>, segment_id: Option<&str>) {
    let tag = element.value().name();
    output.push('<');
    output.push_str(tag);
    if let Some(id) = segment_id {
        output.push_str(" data-segment-id=\"");
        output.push_str(id);
        output.push('"');
    }
    for (name, value) in element.value().attrs() {
        if name.eq_ignore_ascii_case("data-segment-id") {
            continue;
        }
        output.push(' ');
        output.push_str(name);
        output.push_str("=\"");
        write_escaped_attribute(output, value);
        output.push('"');
    }
    output.push('>');
}

fn write_escaped_text(output: &mut String, text: &str) {
    for character in text.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            _ => output.push(character),
        }
    }
}

fn write_escaped_attribute(output: &mut String, value: &str) {
    for character in value.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '"' => output.push_str("&quot;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            _ => output.push(character),
        }
    }
}

fn is_void_element(tag: &str) -> bool {
    matches!(
        tag,
        "area"
            | "base"
            | "br"
            | "col"
            | "embed"
            | "hr"
            | "img"
            | "input"
            | "link"
            | "meta"
            | "param"
            | "source"
            | "track"
            | "wbr"
    )
}

fn is_block_element(tag: &str) -> bool {
    matches!(
        tag,
        "address"
            | "article"
            | "aside"
            | "blockquote"
            | "caption"
            | "col"
            | "colgroup"
            | "dd"
            | "details"
            | "div"
            | "dl"
            | "dt"
            | "figcaption"
            | "figure"
            | "footer"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "header"
            | "hr"
            | "li"
            | "main"
            | "nav"
            | "ol"
            | "p"
            | "pre"
            | "section"
            | "summary"
            | "table"
            | "tbody"
            | "td"
            | "tfoot"
            | "th"
            | "thead"
            | "tr"
            | "ul"
    )
}

fn is_block_container(tag: &str) -> bool {
    matches!(
        tag,
        "article"
            | "aside"
            | "caption"
            | "col"
            | "colgroup"
            | "details"
            | "div"
            | "dl"
            | "figure"
            | "footer"
            | "header"
            | "main"
            | "nav"
            | "ol"
            | "section"
            | "tbody"
            | "td"
            | "tfoot"
            | "th"
            | "thead"
            | "tr"
            | "ul"
    )
}

fn is_non_content_subtree(tag: &str) -> bool {
    matches!(
        tag,
        "pre"
            | "table"
            | "img"
            | "script"
            | "style"
            | "noscript"
            | "template"
            | "svg"
            | "math"
            | "iframe"
            | "object"
            | "embed"
            | "canvas"
            | "video"
            | "audio"
            | "form"
            | "select"
            | "textarea"
            | "button"
            | "input"
    )
}

fn adjust_placeholder_boundary(text: &str, limit_end: usize) -> usize {
    let window = &text[..limit_end];
    let Some(open) = window.rfind(PLACEHOLDER_OPEN) else {
        return limit_end;
    };
    let after_open = open + PLACEHOLDER_OPEN.len_utf8();
    if !text[after_open..limit_end]
        .bytes()
        .all(|byte| byte.is_ascii_digit())
    {
        return limit_end;
    }
    let mut closing = limit_end;
    while closing < text.len() && text.as_bytes()[closing].is_ascii_digit() {
        closing += 1;
    }
    if !text[closing..].starts_with(PLACEHOLDER_CLOSE) {
        return limit_end;
    }
    if open > 0 {
        open
    } else {
        closing + PLACEHOLDER_CLOSE.len_utf8()
    }
}

fn best_split(window: &str) -> Option<usize> {
    let characters: Vec<(usize, char)> = window.char_indices().collect();
    let mut newline = None;
    let mut sentence = None;
    let mut secondary = None;
    let mut word = None;
    let mut has_content = false;
    for (position, (byte_index, character)) in characters.iter().enumerate() {
        let after = *byte_index + character.len_utf8();
        if *character == '\n' {
            if has_content {
                newline = Some(after);
            }
        } else if is_sentence_punctuation(*character, &characters, position) {
            sentence = Some(after);
        } else if is_secondary_punctuation(*character) {
            secondary = Some(after);
        } else if is_word_boundary(*character) && has_content {
            word = Some(after);
        }
        if !character.is_whitespace() {
            has_content = true;
        }
    }
    if let Some(position) = newline {
        return Some(position);
    }
    if let Some(position) = sentence {
        return Some(extend_over_closers(window, position));
    }
    if let Some(position) = secondary {
        return Some(extend_over_closers(window, position));
    }
    word
}

fn extend_over_closers(window: &str, position: usize) -> usize {
    let mut end = position;
    for character in window[position..].chars() {
        if !is_closing_character(character) {
            break;
        }
        end += character.len_utf8();
    }
    end
}

fn is_closing_character(character: char) -> bool {
    matches!(
        character,
        '"' | '\'' | ')' | ']' | '}' | '”' | '’' | '）' | '】' | '》' | '」' | '』'
    )
}

fn is_sentence_punctuation(character: char, characters: &[(usize, char)], position: usize) -> bool {
    match character {
        '.' => {
            let previous_is_digit = position
                .checked_sub(1)
                .and_then(|index| characters.get(index))
                .is_some_and(|(_, value)| value.is_ascii_digit());
            let next_is_digit = characters
                .get(position + 1)
                .is_some_and(|(_, value)| value.is_ascii_digit());
            !(previous_is_digit && next_is_digit)
        }
        '!' | '?' | '。' | '！' | '？' | '…' => true,
        _ => false,
    }
}

fn is_secondary_punctuation(character: char) -> bool {
    matches!(
        character,
        ',' | ';' | ':' | '，' | '；' | '：' | '、' | '—' | '–'
    )
}

fn is_word_boundary(character: char) -> bool {
    character.is_whitespace() && character != '\n' && character != '\u{00A0}'
}

#[cfg(test)]
mod tests {
    use super::{prepare, split, valid_placeholders};

    #[test]
    fn keeps_deep_articles_readable_without_recursive_annotation() {
        let html = format!(
            "{}<p>Text</p>{}",
            "<div>".repeat(2000),
            "</div>".repeat(2000)
        );
        let (body, segments) = prepare(&html, "");
        assert_eq!(body, html);
        assert!(segments.is_empty());
    }

    #[test]
    fn prepares_headings_sections_and_inline_code() {
        let (html, segments) = prepare(
            r#"<h2 data-segment-id="old">Automatic <code>Prefix</code> Caching</h2>
               <p>Set <code>max_tokens</code> to <code>128</code>.</p>
               <h3>Details</h3>
               <p>More <code>text</code>.</p>
               <h2>Next</h2>
               <p>Next body.</p>"#,
            "",
        );
        assert!(html.contains(r#"<h2 data-segment-id="s0">"#));
        assert!(!html.contains("old"));
        assert_eq!(segments.len(), 6);
        assert_eq!(segments[0].id, "s0");
        assert_eq!(segments[0].kind, "heading");
        assert_eq!(segments[0].text, "Automatic ⟦0⟧ Caching");
        assert_eq!(segments[0].codes, vec!["Prefix"]);
        assert_eq!(segments[0].section, "");
        assert_eq!(segments[1].text, "Set ⟦0⟧ to ⟦1⟧.");
        assert_eq!(segments[1].codes, vec!["max_tokens", "128"]);
        assert_eq!(segments[1].section, "Automatic Prefix Caching");
        assert_eq!(segments[2].section, "Automatic Prefix Caching");
        assert_eq!(segments[3].section, "Details");
        assert_eq!(segments[4].section, "");
        assert_eq!(segments[5].section, "Next");
    }

    #[test]
    fn handles_lists_quotes_containers_and_skipped_subtrees() {
        let (html, segments) = prepare(
            r#"<ul>
                 <li>Parent <code>item</code><ul><li>Child</li></ul></li>
                 <li><p>Wrapped paragraph</p></li>
               </ul>
               <blockquote><p>Quoted</p></blockquote>
               <div>Plain div</div>
               <div><p>Div paragraph</p></div>
               <pre><code>let ignored = 1;</code></pre>
               <table><tr><td>Cell</td></tr></table>
               <p>Before <img src="x.png" alt="x"> after.</p>
               <p>123</p>
               <p>https://example.com/path</p>
               <p>—</p>"#,
            "",
        );
        let texts: Vec<&str> = segments
            .iter()
            .map(|segment| segment.text.as_str())
            .collect();
        assert_eq!(
            texts,
            vec![
                "Parent ⟦0⟧",
                "Child",
                "Wrapped paragraph",
                "Quoted",
                "Plain div",
                "Div paragraph",
                "Before after."
            ]
        );
        assert!(html.contains(r#"<li data-segment-id="s0">"#));
        assert!(html.contains(r#"<p data-segment-id="s2">Wrapped paragraph</p>"#));
        assert!(html.contains("<pre><code>let ignored = 1;</code></pre>"));
        assert!(html.contains("<table><tbody><tr><td>Cell</td></tr></tbody></table>"));
    }

    #[test]
    fn preserves_inline_formatting_for_translation() {
        let (_, segments) = prepare(
            r#"<h2><strong>Bold <code>Title</code></strong></h2>
               <p>Use <strong>careful</strong> and <em>fast</em> paths.</p>
               <p><strong>https://example.com</strong></p>"#,
            "",
        );
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0].text, "<strong>Bold ⟦0⟧</strong>");
        assert_eq!(segments[0].codes, vec!["Title"]);
        assert_eq!(segments[0].section, "");
        assert_eq!(
            segments[1].text,
            "Use <strong>careful</strong> and <em>fast</em> paths."
        );
        assert_eq!(segments[1].section, "Bold Title");
    }

    #[test]
    fn converts_plain_text_to_marked_html() {
        let (html, segments) = prepare("", "First line\nsecond line.\n\nSecond paragraph.\n\n123");
        assert_eq!(
            html,
            r#"<p data-segment-id="s0">First line<br>second line.</p><p data-segment-id="s1">Second paragraph.</p><p>123</p>"#
        );
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0].text, "First line\nsecond line.");
        assert_eq!(segments[1].text, "Second paragraph.");
    }

    #[test]
    fn splits_without_losing_content_or_breaking_placeholders() {
        let text = "Hello there. Next line⟦0⟧ with words.";
        let chunks = split(text, 14);
        assert_eq!(chunks.concat(), text);
        assert!(
            chunks
                .iter()
                .all(|chunk| !chunk.contains('⟦') || chunk.contains('⟧'))
        );

        let placeholder = "abc⟦0⟧defgh";
        let chunks = split(placeholder, 5);
        assert_eq!(chunks.concat(), placeholder);
        assert!(chunks[1].starts_with("⟦0⟧"));
    }

    #[test]
    fn validates_placeholder_multisets() {
        assert!(valid_placeholders("Set ⟦0⟧ to ⟦1⟧.", "将 ⟦1⟧ 设为 ⟦0⟧。"));
        assert!(!valid_placeholders("Set ⟦0⟧.", "将 0 设为。"));
        assert!(!valid_placeholders("Set ⟦0⟧.", "将 ⟦0⟧⟦0⟧ 设为。"));
        assert!(!valid_placeholders("Set ⟦0⟧.", "将 ⟦0⟧ 和 ⟦1⟧ 设为。"));
        assert!(valid_placeholders("Hello", "你好"));
        assert!(!valid_placeholders("Hello", "你好 ⟦0⟧"));
    }
}
