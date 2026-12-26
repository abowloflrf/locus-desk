use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

use scraper::{ElementRef, Html, Node, Selector};

const MAX_CANDIDATES_PER_SELECTOR: usize = 16;
const MAX_AGGREGATION_BLOCKS: usize = 240;
const MAX_METRICS_NODES: usize = 12_000;
const MAX_WALK_DEPTH: usize = 96;
const MIN_PRUNE_BLOCKS: usize = 4;
const MIN_PRUNE_EFFECTIVE_CHARS: usize = 180;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ExtractionQuality {
    pub is_article: bool,
    pub confidence: u8,
    pub link_density_pct: u8,
    pub paragraph_count: u32,
    pub block_wall_detected: bool,
}

impl Default for ExtractionQuality {
    fn default() -> Self {
        Self {
            is_article: true,
            confidence: 80,
            link_density_pct: 0,
            paragraph_count: 1,
            block_wall_detected: false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct TextMetrics {
    pub effective_chars: usize,
    pub link_effective_chars: usize,
    pub link_count: usize,
    pub punctuation_count: usize,
    pub paragraph_count: usize,
    pub heading_count: usize,
    pub rich_block_count: usize,
}

impl TextMetrics {
    pub(crate) fn link_density(&self) -> f64 {
        if self.effective_chars == 0 {
            0.0
        } else {
            (self.link_effective_chars as f64 / self.effective_chars as f64).clamp(0.0, 1.0)
        }
    }

    pub(crate) fn punctuation_per_100(&self) -> f64 {
        if self.effective_chars == 0 {
            0.0
        } else {
            (self.punctuation_count as f64 * 100.0) / self.effective_chars as f64
        }
    }
}

static SELECTOR_ARTICLE: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse("article, [itemprop=\"articleBody\"]").expect("valid selector")
});
static SELECTOR_MAIN: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("main, [role=\"main\"]").expect("valid selector"));
static SELECTOR_KNOWN_CONTENT: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse(
        ".article-body, .article-content, .entry-content, .post-content, .post-body, \
         .story-content, .story-body, .markdown-body, .prose, .rich-text, \
         #article-body, #article-content, #main-content, #content",
    )
    .expect("valid selector")
});
static SELECTOR_FUZZY_CONTENT: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse("[class*=\"content\"], [id*=\"content\"]").expect("valid selector")
});
static SELECTOR_PROSE_SEEDS: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("p, pre, blockquote, td").expect("valid selector"));
static SELECTOR_BODY: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("body").expect("valid selector"));

pub(crate) fn select_content_container(document: &Html) -> Option<ElementRef<'_>> {
    let mut candidate_boosts = HashMap::new();
    let mut selector_tiers: HashMap<_, u8> = HashMap::new();

    for (selector, tier) in [
        (&*SELECTOR_ARTICLE, 4_u8),
        (&*SELECTOR_MAIN, 3_u8),
        (&*SELECTOR_KNOWN_CONTENT, 3_u8),
        (&*SELECTOR_FUZZY_CONTENT, 2_u8),
    ] {
        let mut seen_in_tier = 0_usize;
        for element in document.select(selector) {
            seen_in_tier += 1;
            if seen_in_tier > MAX_CANDIDATES_PER_SELECTOR {
                break;
            }
            if is_ignored_container_tag(element.value().name()) || is_explicitly_hidden(element) {
                continue;
            }
            let id = element.id();
            selector_tiers
                .entry(id)
                .and_modify(|existing| *existing = (*existing).max(tier))
                .or_insert(tier);
            candidate_boosts.entry(id).or_insert(0.0);
        }
    }

    // Bottom-up prose aggregation finds article containers on pages without semantic landmarks.
    let mut scanned_seeds = 0_usize;
    for seed in document.select(&SELECTOR_PROSE_SEEDS) {
        scanned_seeds += 1;
        if scanned_seeds > MAX_AGGREGATION_BLOCKS {
            break;
        }
        if has_ignored_ancestor(seed) {
            continue;
        }
        let metrics = compute_subtree_metrics(seed, 512);
        let is_code = seed.value().name() == "pre";
        if !is_code && (metrics.effective_chars < 40 || metrics.link_density() > 0.5) {
            continue;
        }
        if is_code && metrics.effective_chars < 20 {
            continue;
        }
        let seed_points = (metrics.effective_chars.min(400) as f64) * 0.12
            + (metrics.punctuation_count.min(12) as f64) * 2.0
            + if is_code { 18.0 } else { 8.0 };

        for (distance, ancestor) in seed
            .ancestors()
            .filter_map(ElementRef::wrap)
            .take(3)
            .enumerate()
        {
            let tag = ancestor.value().name();
            if matches!(tag, "html" | "body" | "head") || is_ignored_container_tag(tag) {
                break;
            }
            let decay = match distance {
                0 => 1.0,
                1 => 0.55,
                _ => 0.25,
            };
            *candidate_boosts.entry(ancestor.id()).or_insert(0.0) += seed_points * decay;
        }
    }

    let mut scored = Vec::with_capacity(candidate_boosts.len());
    for (id, agg_boost) in candidate_boosts {
        let Some(node) = document.tree.get(id) else {
            continue;
        };
        let Some(element) = ElementRef::wrap(node) else {
            continue;
        };
        let metrics = compute_subtree_metrics(element, MAX_METRICS_NODES);
        if metrics.effective_chars == 0 {
            continue;
        }
        let tier = selector_tiers.get(&id).copied().unwrap_or(1);
        let score = score_container(element, metrics, tier, agg_boost);
        if score > 0.0 {
            scored.push((id, score, metrics));
        }
    }

    if scored.is_empty() {
        return document.select(&SELECTOR_BODY).next();
    }

    scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    // Prefer a tighter descendant container when it captures most of the clean prose
    // with lower link density (avoids swallowing sibling sidebars/comments inside <main>).
    let (mut best_id, mut best_score, mut best_metrics) = scored[0];
    for &(cand_id, cand_score, cand_metrics) in scored.iter().skip(1).take(12) {
        if cand_score < best_score * 0.62 {
            break;
        }
        if document
            .tree
            .get(cand_id)
            .is_some_and(|node| node.ancestors().any(|item| item.id() == best_id))
        {
            let coverage =
                cand_metrics.effective_chars as f64 / best_metrics.effective_chars.max(1) as f64;
            let density_improved = cand_metrics.link_density() + 0.05 < best_metrics.link_density();
            let tighter_article = document
                .tree
                .get(cand_id)
                .and_then(ElementRef::wrap)
                .is_some_and(|el| {
                    el.value().name() == "article" || el.attr("itemprop") == Some("articleBody")
                });
            if coverage >= 0.72 && (density_improved || tighter_article) {
                best_id = cand_id;
                best_score = cand_score;
                best_metrics = cand_metrics;
            }
        }
    }

    document.tree.get(best_id).and_then(ElementRef::wrap)
}

fn score_container(
    element: ElementRef<'_>,
    metrics: TextMetrics,
    selector_tier: u8,
    aggregation_boost: f64,
) -> f64 {
    let link_density = metrics.link_density();
    let density_multiplier = if link_density <= 0.15 {
        1.0
    } else if link_density <= 0.35 {
        1.0 - (link_density - 0.15) * 2.25
    } else if link_density <= 0.60 {
        0.55 - (link_density - 0.35) * 1.6
    } else {
        0.05
    };

    let tier_multiplier = match selector_tier {
        4 => 1.35,
        3 => 1.20,
        2 => 1.05,
        _ => 1.0,
    };

    let lexical = lexical_signal(element);
    let lexical_multiplier = if lexical >= 2 {
        1.25
    } else if lexical == 1 {
        1.10
    } else if lexical <= -2 {
        0.20
    } else if lexical == -1 {
        0.55
    } else {
        1.0
    };

    let base_text = metrics.effective_chars as f64;
    let prose_bonus = (metrics.paragraph_count.min(40) as f64) * 24.0
        + (metrics.rich_block_count.min(12) as f64) * 32.0
        + (metrics.punctuation_count.min(120) as f64) * 2.5
        + aggregation_boost.min(base_text * 0.5);

    (base_text + prose_bonus) * density_multiplier * tier_multiplier * lexical_multiplier
}

pub(crate) fn prune_boilerplate_blocks(fragment: &mut Html) {
    let root = fragment.root_element();
    let total_metrics = compute_subtree_metrics(root, MAX_METRICS_NODES);
    if total_metrics.effective_chars < MIN_PRUNE_EFFECTIVE_CHARS {
        return;
    }

    // Pass 1: Detach explicitly hidden nodes, ARIA boilerplate landmarks, and strong noise subtrees.
    let mut detach_ids = Vec::new();
    let mut stack: Vec<_> = root
        .children()
        .filter_map(ElementRef::wrap)
        .map(|el| (el.id(), 0_usize))
        .collect();
    let mut visited = 0_usize;

    while let Some((node_id, depth)) = stack.pop() {
        if depth > MAX_WALK_DEPTH {
            continue;
        }
        visited += 1;
        if visited > MAX_METRICS_NODES {
            break;
        }
        let Some(node) = fragment.tree.get(node_id) else {
            continue;
        };
        let Some(element) = ElementRef::wrap(node) else {
            continue;
        };
        let tag = element.value().name();
        if matches!(tag, "pre" | "code") {
            continue;
        }
        if is_strong_boilerplate_subtree(element, total_metrics.effective_chars) {
            detach_ids.push(node_id);
            continue;
        }
        for child in element.children().filter_map(ElementRef::wrap) {
            stack.push((child.id(), depth + 1));
        }
    }

    for id in detach_ids {
        if let Some(mut node) = fragment.tree.get_mut(id) {
            node.detach();
        }
    }

    // Pass 2: Window-aware sequential block classification (webxtract-inspired).
    let drop_ids = {
        let root = fragment.root_element();
        let surviving_metrics = compute_subtree_metrics(root, MAX_METRICS_NODES);
        if surviving_metrics.effective_chars < MIN_PRUNE_EFFECTIVE_CHARS {
            return;
        }

        let mut blocks = Vec::new();
        collect_content_blocks(root, 0, &mut blocks);
        if blocks.len() < MIN_PRUNE_BLOCKS {
            return;
        }

        let local_scores: Vec<f64> = blocks.iter().map(|entry| entry.local_score).collect();
        let mut final_scores = vec![0.0_f64; blocks.len()];
        for i in 0..blocks.len() {
            let mut neighbor_sum = 0.0;
            let mut neighbor_weight = 0.0;
            for (offset, weight) in [(-2_isize, 0.15), (-1, 0.35), (1, 0.35), (2, 0.15)] {
                let idx = i as isize + offset;
                if idx >= 0 && (idx as usize) < blocks.len() {
                    neighbor_sum += local_scores[idx as usize] * weight;
                    neighbor_weight += weight;
                }
            }
            let context = if neighbor_weight > 0.0 {
                neighbor_sum / neighbor_weight
            } else {
                0.0
            };
            final_scores[i] = local_scores[i] + 0.45 * context;
        }

        let mut drop_flags = vec![false; blocks.len()];

        // Trim leading boilerplate blocks.
        for i in 0..blocks.len() {
            if blocks[i].protected {
                break;
            }
            if final_scores[i] < -0.15 || (local_scores[i] <= -0.55 && final_scores[i] < 0.05) {
                drop_flags[i] = true;
            } else {
                break;
            }
        }

        // Trim trailing boilerplate section starting at a boilerplate section heading
        // (e.g. "Related Posts", "Comments", "推荐阅读") when near the tail of the document.
        let tail_start_floor = blocks.len() / 2;
        let mut trailing_cut: Option<usize> = None;
        for i in tail_start_floor..blocks.len() {
            if blocks[i].is_boilerplate_heading {
                let tail_prose_chars: usize = blocks[i..]
                    .iter()
                    .filter(|b| b.local_score >= 0.45)
                    .map(|b| b.effective_chars)
                    .sum();
                if tail_prose_chars < surviving_metrics.effective_chars / 4 {
                    trailing_cut = Some(i);
                    break;
                }
            }
        }
        if let Some(cut) = trailing_cut {
            for flag in &mut drop_flags[cut..] {
                *flag = true;
            }
        }

        // Trim remaining trailing negative blocks.
        for i in (0..blocks.len()).rev() {
            if drop_flags[i] {
                continue;
            }
            if blocks[i].protected {
                break;
            }
            if final_scores[i] < -0.15 || (local_scores[i] <= -0.55 && final_scores[i] < 0.05) {
                drop_flags[i] = true;
            } else {
                break;
            }
        }

        // Excise strongly negative interior boilerplate cards/boxes while preserving prose and neutral lists surrounded by prose.
        for i in 0..blocks.len() {
            if drop_flags[i] || blocks[i].protected {
                continue;
            }
            if local_scores[i] <= -0.65
                && final_scores[i] <= -0.30
                && (blocks[i].lexical < 0 || !blocks[i].is_list)
            {
                drop_flags[i] = true;
            }
        }

        // Safety valve: never drop more than 75% of clean content during block pruning.
        let kept_chars: usize = blocks
            .iter()
            .enumerate()
            .filter(|(i, _)| !drop_flags[*i])
            .map(|(_, b)| b.effective_chars)
            .sum();
        if kept_chars * 4 < surviving_metrics.effective_chars {
            return;
        }

        blocks
            .iter()
            .enumerate()
            .filter(|(i, _)| drop_flags[*i])
            .map(|(_, b)| b.element.id())
            .collect::<Vec<_>>()
    };

    for id in drop_ids {
        if let Some(mut node) = fragment.tree.get_mut(id) {
            node.detach();
        }
    }
}

pub(crate) fn assess_extraction_quality(
    document: &Html,
    safe_html: &str,
    plain_text: &str,
) -> ExtractionQuality {
    let safe_fragment = Html::parse_fragment(safe_html);
    let safe_metrics = compute_subtree_metrics(safe_fragment.root_element(), MAX_METRICS_NODES);
    let page_metrics = document
        .select(&SELECTOR_BODY)
        .next()
        .map(|body| compute_subtree_metrics(body, MAX_METRICS_NODES))
        .unwrap_or(safe_metrics);

    let body_chars = effective_str_len(plain_text);
    let link_density = safe_metrics.link_density();
    let link_density_pct = (link_density * 100.0).round().clamp(0.0, 100.0) as u8;
    let paragraph_count = u32::try_from(
        safe_metrics
            .paragraph_count
            .saturating_add(safe_metrics.rich_block_count),
    )
    .unwrap_or(u32::MAX);
    let body_ratio = if page_metrics.effective_chars == 0 {
        1.0
    } else {
        (safe_metrics.effective_chars as f64 / page_metrics.effective_chars as f64).clamp(0.0, 1.0)
    };
    let block_wall_detected = detect_block_wall(plain_text, body_chars);

    let mut score: f64 = 0.0;
    score += match body_chars {
        0..=79 => 10.0,
        80..=249 => 28.0,
        250..=599 => 44.0,
        600..=1_499 => 56.0,
        _ => 64.0,
    };
    score += match paragraph_count {
        0 => 0.0,
        1 => 8.0,
        2 => 14.0,
        3..=5 => 20.0,
        _ => 24.0,
    };
    if safe_metrics.punctuation_per_100() >= 0.8 || safe_metrics.rich_block_count > 0 {
        score += 8.0;
    }
    if body_ratio >= 0.25 {
        score += 6.0;
    } else if body_ratio < 0.08 && body_chars < 600 {
        score -= 12.0;
    }

    if link_density > 0.70 {
        score -= 55.0;
    } else if link_density > 0.50 {
        score -= 35.0;
    } else if link_density > 0.35 {
        score -= 15.0;
    }

    if block_wall_detected {
        score = score.min(20.0);
    }

    let confidence = score.round().clamp(0.0, 100.0) as u8;
    let is_article = !block_wall_detected && confidence >= 45 && link_density_pct < 65;

    ExtractionQuality {
        is_article,
        confidence,
        link_density_pct,
        paragraph_count,
        block_wall_detected,
    }
}

fn detect_block_wall(plain_text: &str, effective_chars: usize) -> bool {
    if effective_chars > 1_200 {
        return false;
    }
    let lower = plain_text.to_ascii_lowercase();
    let wall_phrases = [
        "enable javascript",
        "please enable javascript",
        "javascript is disabled",
        "verify you are human",
        "are you a robot",
        "checking your browser",
        "just a moment...",
        "attention required",
        "access denied",
        "subscribe to continue reading",
        "sign in to continue reading",
        "log in to continue reading",
        "create a free account to continue",
        "this article is for subscribers",
        "please turn on cookies",
        "captcha",
        "请开启 javascript",
        "请启用 javascript",
        "请完成人机验证",
        "登录后继续阅读",
        "订阅后继续阅读",
    ];
    let hits = wall_phrases
        .iter()
        .filter(|phrase| lower.contains(**phrase))
        .count();
    hits >= 2 || (hits == 1 && effective_chars < 450)
}

struct BlockEntry<'a> {
    element: ElementRef<'a>,
    effective_chars: usize,
    local_score: f64,
    lexical: i8,
    is_list: bool,
    protected: bool,
    is_boilerplate_heading: bool,
}

fn collect_content_blocks<'a>(
    element: ElementRef<'a>,
    depth: usize,
    out: &mut Vec<BlockEntry<'a>>,
) {
    if depth > MAX_WALK_DEPTH || out.len() >= 512 {
        return;
    }
    for child in element.children().filter_map(ElementRef::wrap) {
        let tag = child.value().name();
        if is_ignored_container_tag(tag) {
            continue;
        }
        let is_transparent_wrapper =
            matches!(tag, "div" | "section" | "article" | "main" | "header")
                && has_block_child(child)
                && !is_atomic_boilerplate_card(child);
        if is_transparent_wrapper {
            collect_content_blocks(child, depth + 1, out);
            continue;
        }
        if is_block_tag(tag) {
            let entry = evaluate_block(child);
            if entry.effective_chars > 0 || entry.protected {
                out.push(entry);
            }
        }
    }
}

fn is_atomic_boilerplate_card(element: ElementRef<'_>) -> bool {
    let lexical = lexical_signal(element);
    if lexical > -2 {
        return false;
    }
    let metrics = compute_subtree_metrics(element, 512);
    metrics.effective_chars < 900 && metrics.paragraph_count <= 2
}

fn evaluate_block<'a>(element: ElementRef<'a>) -> BlockEntry<'a> {
    let tag = element.value().name();
    let metrics = compute_subtree_metrics(element, 1_024);
    let link_density = metrics.link_density();
    let lexical = lexical_signal(element);
    let text = collect_clean_text_bounded(element, 240);
    let trimmed = text.trim();

    let is_list = matches!(tag, "ul" | "ol");

    if matches!(tag, "pre" | "table") && lexical >= 0 && link_density < 0.65 {
        return BlockEntry {
            element,
            effective_chars: metrics.effective_chars.max(60),
            local_score: 0.85,
            lexical,
            is_list,
            protected: true,
            is_boilerplate_heading: false,
        };
    }

    if tag == "figure" {
        let has_img = element
            .descendants()
            .filter_map(ElementRef::wrap)
            .take(32)
            .any(|el| el.value().name() == "img");
        if has_img && link_density < 0.5 && lexical >= 0 {
            return BlockEntry {
                element,
                effective_chars: metrics.effective_chars.max(40),
                local_score: 0.75,
                lexical,
                is_list,
                protected: true,
                is_boilerplate_heading: false,
            };
        }
    }

    if matches!(tag, "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
        let boilerplate_heading = is_boilerplate_heading_text(trimmed);
        let score = if boilerplate_heading {
            -0.85
        } else if link_density > 0.85 && lexical < 0 {
            -0.55
        } else {
            0.25
        };
        return BlockEntry {
            element,
            effective_chars: metrics.effective_chars,
            local_score: score,
            lexical,
            is_list,
            protected: false,
            is_boilerplate_heading: boilerplate_heading,
        };
    }

    let mut score: f64 = 0.0;
    if metrics.effective_chars >= 100 && link_density < 0.30 {
        score += 0.85;
    } else if metrics.effective_chars >= 50 && link_density < 0.35 {
        score += 0.55;
    } else if metrics.effective_chars >= 20 && link_density < 0.35 {
        score += 0.25;
    } else if metrics.effective_chars < 20 {
        score -= 0.20;
    }

    if metrics.punctuation_count >= 2 && link_density < 0.35 {
        score += 0.20;
    }

    if tag == "blockquote" && link_density < 0.45 && metrics.effective_chars >= 20 {
        score += 0.35;
    }

    if tag == "aside" {
        score -= if link_density > 0.35 || lexical < 0 {
            0.70
        } else {
            0.25
        };
    }

    if link_density >= 0.75 && (metrics.link_count >= 2 || metrics.effective_chars >= 12) {
        score -= 0.95;
    } else if link_density >= 0.55 && metrics.link_count >= 2 {
        score -= 0.65;
    } else if link_density >= 0.40 && matches!(tag, "ul" | "ol" | "div" | "aside") {
        score -= 0.35;
    }

    if lexical <= -2 {
        score -= 0.80;
    } else if lexical == -1 {
        score -= 0.40;
    } else if lexical >= 1 {
        score += 0.20;
    }

    if is_short_ui_boilerplate(trimmed) {
        score -= 0.85;
    }

    let protected = tag == "blockquote" && score >= 0.5 && link_density < 0.35 && lexical >= 0;

    BlockEntry {
        element,
        effective_chars: metrics.effective_chars,
        local_score: score.clamp(-1.0, 1.0),
        lexical,
        is_list,
        protected,
        is_boilerplate_heading: false,
    }
}

fn is_strong_boilerplate_subtree(element: ElementRef<'_>, total_container_chars: usize) -> bool {
    if is_explicitly_hidden(element) {
        return true;
    }
    if let Some(role) = element.attr("role") {
        let role = role.trim();
        if matches!(
            role.to_ascii_lowercase().as_str(),
            "navigation"
                | "complementary"
                | "banner"
                | "contentinfo"
                | "search"
                | "dialog"
                | "alertdialog"
        ) {
            let sub = compute_subtree_metrics(element, 1_024);
            if sub.effective_chars * 100 <= total_container_chars.saturating_mul(55) {
                return true;
            }
        }
    }

    let lexical = lexical_signal(element);
    if lexical <= -2 {
        let sub = compute_subtree_metrics(element, 1_024);
        if sub.effective_chars * 100 <= total_container_chars.saturating_mul(55) {
            return true;
        }
    }
    false
}

pub(crate) fn compute_subtree_metrics(root: ElementRef<'_>, max_nodes: usize) -> TextMetrics {
    let mut metrics = TextMetrics::default();
    let mut stack = vec![(*root, 0_usize, root.value().name() == "a")];
    let mut visited = 0_usize;

    while let Some((node, depth, inside_link)) = stack.pop() {
        if depth > MAX_WALK_DEPTH {
            continue;
        }
        visited += 1;
        if visited > max_nodes {
            break;
        }
        match node.value() {
            Node::Element(el) => {
                let tag = el.name();
                if depth > 0 && (is_ignored_container_tag(tag) || element_is_hidden(el)) {
                    continue;
                }
                let is_link = tag == "a";
                if is_link {
                    metrics.link_count += 1;
                }
                if matches!(tag, "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
                    metrics.heading_count += 1;
                }
                if matches!(tag, "pre" | "table" | "blockquote") {
                    metrics.rich_block_count += 1;
                }
                if tag == "p"
                    && let Some(el_ref) = ElementRef::wrap(node)
                    && quick_direct_effective_chars(el_ref) >= 40
                {
                    metrics.paragraph_count += 1;
                }
                let next_inside_link = inside_link || is_link;
                for child in node.children() {
                    stack.push((child, depth + 1, next_inside_link));
                }
            }
            Node::Text(text) => {
                let (eff, punct) = measure_text(text);
                metrics.effective_chars += eff;
                metrics.punctuation_count += punct;
                if inside_link {
                    metrics.link_effective_chars += eff;
                }
            }
            _ => {}
        }
    }
    metrics
}

fn quick_direct_effective_chars(element: ElementRef<'_>) -> usize {
    let mut total = 0_usize;
    let mut stack = vec![(*element, 0_usize)];
    let mut visited = 0_usize;
    while let Some((node, depth)) = stack.pop() {
        if depth > 16 || total >= 40 {
            break;
        }
        visited += 1;
        if visited > 64 {
            break;
        }
        match node.value() {
            Node::Element(el) => {
                if depth > 0 && (is_ignored_container_tag(el.name()) || element_is_hidden(el)) {
                    continue;
                }
                for child in node.children() {
                    stack.push((child, depth + 1));
                }
            }
            Node::Text(text) => {
                total += effective_str_len(text);
            }
            _ => {}
        }
    }
    total
}

fn collect_clean_text_bounded(element: ElementRef<'_>, max_chars: usize) -> String {
    let mut out = String::new();
    let mut stack = vec![(*element, 0_usize)];
    let mut visited = 0_usize;
    let mut char_count = 0_usize;

    while let Some((node, depth)) = stack.pop() {
        if depth > 24 || char_count >= max_chars {
            break;
        }
        visited += 1;
        if visited > 256 {
            break;
        }
        match node.value() {
            Node::Element(el) => {
                if depth > 0 && (is_ignored_container_tag(el.name()) || element_is_hidden(el)) {
                    continue;
                }
                let children: Vec<_> = node.children().collect();
                for child in children.into_iter().rev() {
                    stack.push((child, depth + 1));
                }
            }
            Node::Text(text) => {
                for ch in text.chars() {
                    if ch.is_whitespace() {
                        if !out.ends_with(' ') && !out.is_empty() {
                            out.push(' ');
                            char_count += 1;
                        }
                    } else {
                        out.push(ch);
                        char_count += 1;
                    }
                    if char_count >= max_chars {
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

pub(crate) fn effective_str_len(text: &str) -> usize {
    measure_text(text).0
}

fn measure_text(text: &str) -> (usize, usize) {
    let mut effective = 0_usize;
    let mut punctuation = 0_usize;
    for ch in text.chars() {
        if ch.is_whitespace() {
            continue;
        }
        if is_sentence_punctuation(ch) {
            punctuation += 1;
        }
        effective += if is_cjk(ch) { 2 } else { 1 };
    }
    (effective, punctuation)
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

fn is_sentence_punctuation(ch: char) -> bool {
    matches!(
        ch,
        '.' | ',' | '!' | '?' | ';' | ':' | '。' | '，' | '！' | '？' | '；' | '：' | '、'
    )
}

fn is_ignored_container_tag(tag: &str) -> bool {
    matches!(
        tag,
        "script"
            | "style"
            | "noscript"
            | "template"
            | "nav"
            | "footer"
            | "form"
            | "iframe"
            | "object"
            | "embed"
            | "svg"
            | "canvas"
            | "audio"
            | "video"
            | "dialog"
            | "select"
            | "textarea"
            | "button"
            | "input"
            | "option"
    )
}

fn has_ignored_ancestor(element: ElementRef<'_>) -> bool {
    element
        .ancestors()
        .filter_map(ElementRef::wrap)
        .any(|ancestor| {
            is_ignored_container_tag(ancestor.value().name()) || is_explicitly_hidden(ancestor)
        })
}

fn is_explicitly_hidden(element: ElementRef<'_>) -> bool {
    element_is_hidden(element.value())
}

fn element_is_hidden(element: &scraper::node::Element) -> bool {
    if element.attr("hidden").is_some() {
        return true;
    }
    if element
        .attr("aria-hidden")
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"))
    {
        return true;
    }
    if let Some(style) = element.attr("style") {
        let compact: String = style
            .chars()
            .filter(|ch| !ch.is_whitespace())
            .map(|ch| ch.to_ascii_lowercase())
            .collect();
        if compact.contains("display:none") || compact.contains("visibility:hidden") {
            return true;
        }
    }
    false
}

fn has_block_child(element: ElementRef<'_>) -> bool {
    element
        .children()
        .filter_map(ElementRef::wrap)
        .any(|child| is_block_tag(child.value().name()))
}

fn is_block_tag(tag: &str) -> bool {
    matches!(
        tag,
        "address"
            | "article"
            | "aside"
            | "blockquote"
            | "details"
            | "div"
            | "dl"
            | "figcaption"
            | "figure"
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
            | "ol"
            | "p"
            | "pre"
            | "section"
            | "table"
            | "ul"
    )
}

fn lexical_signal(element: ElementRef<'_>) -> i8 {
    let mut score: i8 = 0;
    let mut combined = String::new();
    for attr in ["class", "id"] {
        if let Some(value) = element.attr(attr) {
            if !combined.is_empty() {
                combined.push(' ');
            }
            combined.push_str(value);
        }
    }
    if combined.is_empty() {
        return 0;
    }

    let tokens = split_identifier_tokens(&combined);
    let token_set: HashSet<&str> = tokens.iter().map(String::as_str).collect();
    let lower = combined.to_ascii_lowercase();

    for phrase in [
        "article-body",
        "article-content",
        "entry-content",
        "post-content",
        "post-body",
        "story-content",
        "story-body",
        "main-content",
        "markdown-body",
        "rich-text",
        "blog-post",
        "doc-content",
    ] {
        if lower.contains(phrase) {
            score = score.saturating_add(2);
        }
    }

    for token in ["article", "prose", "story", "markdown", "entry", "post"] {
        if token_set.contains(token) {
            score = score.saturating_add(1);
        }
    }

    for phrase in [
        "related-posts",
        "related-articles",
        "recommended-posts",
        "share-buttons",
        "social-share",
        "author-bio",
        "author-card",
        "author-box",
        "table-of-contents",
        "newsletter-box",
        "subscribe-box",
        "comment-list",
        "comments-section",
        "read-more",
        "cookie-banner",
        "sign-up",
    ] {
        if lower.contains(phrase) {
            score = score.saturating_sub(3);
        }
    }

    for token in [
        "comment",
        "comments",
        "disqus",
        "respond",
        "related",
        "recommend",
        "recommended",
        "recirc",
        "trending",
        "popular",
        "sidebar",
        "rail",
        "widget",
        "share",
        "social",
        "newsletter",
        "subscribe",
        "signup",
        "promo",
        "sponsor",
        "sponsored",
        "advert",
        "advertisement",
        "adsense",
        "adslot",
        "ad",
        "ads",
        "breadcrumb",
        "breadcrumbs",
        "pagination",
        "pager",
        "toc",
        "cookie",
        "consent",
        "popup",
        "modal",
        "paywall",
        "toolbar",
    ] {
        if token_set.contains(token) {
            score = score.saturating_sub(2);
        }
    }

    score.clamp(-3, 3)
}

fn split_identifier_tokens(value: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut prev_is_lower = false;

    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() {
            if ch.is_ascii_uppercase() && prev_is_lower && !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
            current.push(ch.to_ascii_lowercase());
            prev_is_lower = ch.is_ascii_lowercase();
        } else {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
            prev_is_lower = false;
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn is_boilerplate_heading_text(text: &str) -> bool {
    let normalized = text.trim().to_ascii_lowercase();
    if normalized.is_empty() || normalized.len() > 64 {
        return false;
    }
    matches!(
        normalized.as_str(),
        "related"
            | "related posts"
            | "related articles"
            | "related stories"
            | "recommended"
            | "recommended for you"
            | "more from"
            | "read more"
            | "read next"
            | "up next"
            | "comments"
            | "leave a comment"
            | "leave a reply"
            | "discussion"
            | "share this"
            | "share this article"
            | "subscribe"
            | "newsletter"
            | "trending"
            | "most popular"
            | "popular posts"
            | "about the author"
            | "相关阅读"
            | "相关文章"
            | "推荐阅读"
            | "猜你喜欢"
            | "热门文章"
            | "评论"
            | "发表评论"
            | "读者评论"
            | "关于作者"
            | "作者简介"
            | "分享到"
    ) || normalized.starts_with("more from ")
        || normalized.starts_with("related ")
}

fn is_short_ui_boilerplate(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || effective_str_len(trimmed) > 64 {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "share"
            | "tweet"
            | "copy link"
            | "print"
            | "email"
            | "bookmark"
            | "subscribe"
            | "sign up"
            | "sign in"
            | "log in"
            | "read more"
            | "continue reading"
            | "advertisement"
            | "sponsored"
            | "previous"
            | "next"
            | "back to top"
            | "分享"
            | "收藏"
            | "点赞"
            | "举报"
            | "返回顶部"
            | "上一篇"
            | "下一篇"
    )
}
