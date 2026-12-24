use comrak::{
    Arena, Options, format_html,
    nodes::{AstNode, ListType, NodeValue, TableAlignment},
    parse_document,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MarkdownBlock {
    Heading {
        id: String,
        content: Vec<MarkdownInline>,
        level: u8,
        text: String,
    },
    Paragraph {
        content: Vec<MarkdownInline>,
        text: String,
    },
    CodeBlock {
        code: String,
        lang: String,
    },
    /// A fenced code block whose language token is `mermaid`.
    Mermaid {
        /// Zero-based position among the document's diagram blocks, in
        /// document order including nested blocks.
        index: usize,
        code: String,
    },
    Blockquote {
        children: Vec<MarkdownBlock>,
    },
    List {
        ordered: bool,
        start: usize,
        items: Vec<MarkdownListItem>,
    },
    Table {
        header: Vec<MarkdownTableCell>,
        rows: Vec<Vec<MarkdownTableCell>>,
    },
    ThematicBreak,
    /// Text of a tight list item. It has no `<p>` wrapper and no template.
    TightText {
        content: Vec<MarkdownInline>,
    },
    Html {
        html: String,
    },
}

/// Inline content of a block. Strings are unescaped unless noted otherwise;
/// the renderer escapes them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MarkdownInline {
    Text(String),
    Code(String),
    Emphasis(Vec<MarkdownInline>),
    Strong(Vec<MarkdownInline>),
    Link {
        /// Normalized URL, or empty when the scheme is not allowed.
        href: String,
        title: String,
        children: Vec<MarkdownInline>,
    },
    Image {
        /// Normalized URL, or empty when the scheme is not allowed.
        src: String,
        alt: String,
        title: String,
    },
    /// A source newline kept as whitespace.
    SoftBreak,
    /// `<br />`
    LineBreak,
    /// `<wbr />`
    WordBreak,
    /// Raw inline HTML, emitted as is. Only produced when raw HTML is allowed.
    Html(String),
    /// Raw inline HTML when raw HTML is not allowed. It is shown as escaped
    /// source, and like `Html` it is not part of the plain text.
    EscapedHtml(String),
}

/// Plain text of inline content, as used for the `text` template value.
pub(crate) fn plain_text(inlines: &[MarkdownInline]) -> String {
    inlines
        .iter()
        .map(|inline| match inline {
            MarkdownInline::Text(text) | MarkdownInline::Code(text) => text.clone(),
            MarkdownInline::Emphasis(children)
            | MarkdownInline::Strong(children)
            | MarkdownInline::Link { children, .. } => plain_text(children),
            MarkdownInline::Image { alt, .. } => alt.clone(),
            MarkdownInline::SoftBreak | MarkdownInline::LineBreak | MarkdownInline::WordBreak => {
                " ".to_owned()
            }
            MarkdownInline::Html(_) | MarkdownInline::EscapedHtml(_) => String::new(),
        })
        .collect()
}

/// Language token that marks a fenced code block as a mermaid diagram.
pub const MERMAID_LANGUAGE: &str = "mermaid";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkdownTableCell {
    pub content: Vec<MarkdownInline>,
    pub text: String,
    /// Column alignment: `""`, `"left"`, `"center"`, or `"right"`.
    pub align: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkdownListItem {
    pub children: Vec<MarkdownBlock>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LineBreakMode {
    #[default]
    Markdown,
    Br,
    Wbr,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MarkdownOptions {
    pub allow_raw_html: bool,
    pub line_break_mode: LineBreakMode,
}

pub fn parse_markdown(markdown: &str) -> Vec<MarkdownBlock> {
    parse_markdown_with_options(markdown, MarkdownOptions::default())
}

pub fn parse_markdown_with_options(markdown: &str, options: MarkdownOptions) -> Vec<MarkdownBlock> {
    let arena = Arena::new();
    let parse_options = comrak_options();
    let root = parse_document(&arena, markdown, &parse_options);

    let mut blocks = root
        .children()
        .filter_map(|node| parse_block(node, options))
        .collect::<Vec<_>>();
    deduplicate_heading_ids(&mut blocks, &mut HeadingIdRegistry::default());
    assign_diagram_indices(&mut blocks, &mut 0);
    blocks
}

/// Numbers diagram blocks in document order, including nested blocks.
fn assign_diagram_indices(blocks: &mut [MarkdownBlock], next_index: &mut usize) {
    for block in blocks {
        match block {
            MarkdownBlock::Mermaid { index, .. } => {
                *index = *next_index;
                *next_index += 1;
            }
            MarkdownBlock::Blockquote { children, .. } => {
                assign_diagram_indices(children, next_index);
            }
            MarkdownBlock::List { items, .. } => {
                for item in items {
                    assign_diagram_indices(&mut item.children, next_index);
                }
            }
            _ => {}
        }
    }
}

/// Tracks heading ids already used in one document.
#[derive(Default)]
struct HeadingIdRegistry {
    used: HashSet<String>,
    /// Next suffix to try for each base id, so repeated headings do not
    /// re-scan every suffix assigned before them.
    next_suffix: HashMap<String, usize>,
}

impl HeadingIdRegistry {
    /// Returns `id` if it is unused, otherwise the first unused `{id}-{n}`.
    fn claim(&mut self, id: String) -> String {
        if self.used.insert(id.clone()) {
            return id;
        }
        let suffix = self.next_suffix.entry(id.clone()).or_insert(1);
        loop {
            let candidate = format!("{id}-{suffix}");
            *suffix += 1;
            if self.used.insert(candidate.clone()) {
                return candidate;
            }
        }
    }
}

/// Make heading ids unique within one document by appending `-1`, `-2`, ...
/// to later duplicates, in document order (including nested blocks).
fn deduplicate_heading_ids(blocks: &mut [MarkdownBlock], registry: &mut HeadingIdRegistry) {
    for block in blocks {
        match block {
            MarkdownBlock::Heading { id, .. } => {
                *id = registry.claim(std::mem::take(id));
            }
            MarkdownBlock::Blockquote { children, .. } => {
                deduplicate_heading_ids(children, registry);
            }
            MarkdownBlock::List { items, .. } => {
                for item in items {
                    deduplicate_heading_ids(&mut item.children, registry);
                }
            }
            _ => {}
        }
    }
}

fn parse_block<'a>(node: &'a AstNode<'a>, options: MarkdownOptions) -> Option<MarkdownBlock> {
    match &node.data().value {
        NodeValue::Heading(heading) => {
            let text = text_content(node);
            Some(MarkdownBlock::Heading {
                id: slugify(&text),
                content: parse_inlines(node, options, LineBreakMode::Markdown),
                level: heading.level,
                text,
            })
        }
        NodeValue::Paragraph => Some(MarkdownBlock::Paragraph {
            content: parse_inlines(node, options, options.line_break_mode),
            text: text_content(node),
        }),
        NodeValue::CodeBlock(code_block) => {
            let code = trim_trailing_newline(&code_block.literal).to_owned();
            let lang = code_block
                .info
                .split_whitespace()
                .next()
                .unwrap_or_default();
            if lang == MERMAID_LANGUAGE {
                // `assign_diagram_indices` numbers diagrams after parsing.
                Some(MarkdownBlock::Mermaid { index: 0, code })
            } else {
                Some(MarkdownBlock::CodeBlock {
                    code,
                    lang: lang.to_owned(),
                })
            }
        }
        NodeValue::BlockQuote => Some(MarkdownBlock::Blockquote {
            children: parse_child_blocks(node, options),
        }),
        NodeValue::List(list) => Some(MarkdownBlock::List {
            ordered: list.list_type == ListType::Ordered,
            start: list.start,
            items: node
                .children()
                .filter_map(|child| parse_list_item(child, options, list.tight))
                .collect(),
        }),
        NodeValue::ThematicBreak(_) => Some(MarkdownBlock::ThematicBreak),
        NodeValue::Table(table) => Some(parse_table(node, &table.alignments, options)),
        NodeValue::HtmlBlock(html_block) => Some(MarkdownBlock::Html {
            html: raw_or_escaped_html(&html_block.literal, options),
        }),
        _ => {
            let html = comrak_html(node, options);
            (!html.trim().is_empty()).then_some(MarkdownBlock::Html { html })
        }
    }
}

fn parse_table<'a>(
    node: &'a AstNode<'a>,
    alignments: &[TableAlignment],
    options: MarkdownOptions,
) -> MarkdownBlock {
    let mut header = Vec::new();
    let mut rows = Vec::new();

    for row in node.children() {
        let NodeValue::TableRow(ref table_row) = row.data().value else {
            continue;
        };
        let cells = row
            .children()
            .enumerate()
            .map(|(column, cell)| MarkdownTableCell {
                content: parse_inlines(cell, options, LineBreakMode::Markdown),
                text: text_content(cell),
                align: table_alignment_name(alignments.get(column)).to_owned(),
            })
            .collect::<Vec<_>>();

        if table_row.header {
            header = cells;
        } else {
            rows.push(cells);
        }
    }

    MarkdownBlock::Table { header, rows }
}

fn table_alignment_name(alignment: Option<&TableAlignment>) -> &'static str {
    match alignment {
        Some(TableAlignment::Left) => "left",
        Some(TableAlignment::Center) => "center",
        Some(TableAlignment::Right) => "right",
        Some(TableAlignment::None) | None => "",
    }
}

fn comrak_options() -> Options<'static> {
    let mut options = Options::default();
    options.extension.table = true;
    options
}

fn parse_child_blocks<'a>(node: &'a AstNode<'a>, options: MarkdownOptions) -> Vec<MarkdownBlock> {
    node.children()
        .filter_map(|child| parse_block(child, options))
        .collect()
}

fn parse_list_item<'a>(
    node: &'a AstNode<'a>,
    options: MarkdownOptions,
    tight: bool,
) -> Option<MarkdownListItem> {
    matches!(node.data().value, NodeValue::Item(_)).then(|| MarkdownListItem {
        children: node
            .children()
            .filter_map(|child| parse_list_item_child(child, options, tight))
            .collect(),
    })
}

fn parse_list_item_child<'a>(
    node: &'a AstNode<'a>,
    options: MarkdownOptions,
    tight: bool,
) -> Option<MarkdownBlock> {
    if tight && matches!(node.data().value, NodeValue::Paragraph) {
        return Some(MarkdownBlock::TightText {
            content: parse_inlines(node, options, LineBreakMode::Markdown),
        });
    }

    parse_block(node, options)
}

/// Renders a block that has no `MarkdownBlock` variant of its own with comrak's
/// formatter.
fn comrak_html<'a>(node: &'a AstNode<'a>, markdown_options: MarkdownOptions) -> String {
    let mut options = comrak_options();
    options.render.escape = !markdown_options.allow_raw_html;

    let mut html = String::new();
    if format_html(node, &options, &mut html).is_err() {
        return String::new();
    }

    html.trim_end().to_owned()
}

fn parse_inlines<'a>(
    node: &'a AstNode<'a>,
    options: MarkdownOptions,
    line_break_mode: LineBreakMode,
) -> Vec<MarkdownInline> {
    let mut inlines = Vec::new();
    for child in node.children() {
        let children = || parse_inlines(child, options, line_break_mode);
        inlines.push(match &child.data().value {
            NodeValue::Text(text) => MarkdownInline::Text(text.to_string()),
            NodeValue::Code(code) => MarkdownInline::Code(code.literal.clone()),
            NodeValue::SoftBreak => match line_break_mode {
                LineBreakMode::Markdown => MarkdownInline::SoftBreak,
                LineBreakMode::Br => MarkdownInline::LineBreak,
                LineBreakMode::Wbr => MarkdownInline::WordBreak,
            },
            NodeValue::LineBreak => MarkdownInline::LineBreak,
            NodeValue::Emph(_) => MarkdownInline::Emphasis(children()),
            NodeValue::Strong(_) => MarkdownInline::Strong(children()),
            NodeValue::HtmlInline(html) if options.allow_raw_html => {
                MarkdownInline::Html(html.clone())
            }
            NodeValue::HtmlInline(html) => MarkdownInline::EscapedHtml(html.clone()),
            NodeValue::Link(link) => MarkdownInline::Link {
                href: safe_url(&link.url).unwrap_or_default(),
                title: link.title.clone(),
                children: children(),
            },
            NodeValue::Image(image) => MarkdownInline::Image {
                src: safe_url(&image.url).unwrap_or_default(),
                alt: text_content(child),
                title: image.title.clone(),
            },
            _ => {
                inlines.extend(children());
                continue;
            }
        });
    }
    inlines
}

/// Returns the normalized, unescaped URL when its scheme is safe for an HTML
/// `href` or `src`, using the same rules as Markdown links and images.
pub(crate) fn safe_url(url: &str) -> Option<String> {
    let normalized_url = normalize_url_for_html_attribute(url);
    is_safe_url(&normalized_url).then_some(normalized_url)
}

fn is_safe_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();

    match scheme(&lower) {
        Some("http" | "https" | "mailto" | "tel") => true,
        Some("data") => [
            "data:image/png",
            "data:image/gif",
            "data:image/jpeg",
            "data:image/webp",
        ]
        .iter()
        .any(|prefix| lower.starts_with(prefix)),
        Some(_) => false,
        None => true,
    }
}

fn normalize_url_for_html_attribute(url: &str) -> String {
    url.chars()
        .filter(|character| !matches!(character, '\t' | '\n' | '\r'))
        .skip_while(|character| is_c0_control_or_space(*character))
        .collect()
}

fn is_c0_control_or_space(character: char) -> bool {
    character <= '\u{20}'
}

fn scheme(url: &str) -> Option<&str> {
    let scheme_end = url.find(':')?;
    let before_scheme_end = &url[..scheme_end];

    if before_scheme_end.is_empty() {
        return None;
    }

    if before_scheme_end
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '+' | '-' | '.'))
        && before_scheme_end
            .chars()
            .next()
            .is_some_and(|character| character.is_ascii_alphabetic())
    {
        Some(before_scheme_end)
    } else {
        None
    }
}

fn text_content<'a>(node: &'a AstNode<'a>) -> String {
    node.children().map(inline_text).collect()
}

fn inline_text<'a>(node: &'a AstNode<'a>) -> String {
    match &node.data().value {
        NodeValue::Text(text) => text.to_string(),
        NodeValue::Code(code) => code.literal.clone(),
        NodeValue::SoftBreak | NodeValue::LineBreak => " ".to_owned(),
        _ => text_content(node),
    }
}

fn trim_trailing_newline(value: &str) -> &str {
    value
        .strip_suffix("\r\n")
        .or_else(|| value.strip_suffix('\n'))
        .unwrap_or(value)
}

fn raw_or_escaped_html(value: &str, options: MarkdownOptions) -> String {
    if options.allow_raw_html {
        value.to_owned()
    } else {
        escape_html(value)
    }
}

pub fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn slugify(value: &str) -> String {
    let mut slug = String::new();
    let mut last_was_separator = false;

    for character in value.chars().flat_map(char::to_lowercase) {
        if character.is_alphanumeric() {
            slug.push(character);
            last_was_separator = false;
        } else if !last_was_separator && !slug.is_empty() {
            slug.push('-');
            last_was_separator = true;
        }
    }

    if last_was_separator {
        slug.pop();
    }

    if slug.is_empty() {
        "section".to_owned()
    } else {
        slug
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(value: &str) -> MarkdownInline {
        MarkdownInline::Text(value.to_owned())
    }

    fn heading_ids(blocks: &[MarkdownBlock]) -> Vec<&str> {
        blocks
            .iter()
            .filter_map(|block| match block {
                MarkdownBlock::Heading { id, .. } => Some(id.as_str()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn heading_ids_keep_non_ascii_letters() {
        let blocks = parse_markdown("## はじめに\n\n## 選択肢1: GitHub Actionsへ移行する\n");

        assert_eq!(
            heading_ids(&blocks),
            ["はじめに", "選択肢1-github-actionsへ移行する"]
        );
    }

    #[test]
    fn duplicate_heading_ids_get_numeric_suffixes() {
        let blocks = parse_markdown("## Intro\n\n## Intro\n\n## Intro-1\n\n## Intro\n\n## !!!\n");

        assert_eq!(
            heading_ids(&blocks),
            ["intro", "intro-1", "intro-1-1", "intro-2", "section"]
        );
    }

    #[test]
    fn duplicate_heading_ids_skip_suffixes_used_by_other_headings() {
        let blocks = parse_markdown("## A-1\n\n## A\n\n## A\n\n## A-2\n\n## A\n");

        assert_eq!(heading_ids(&blocks), ["a-1", "a", "a-2", "a-2-1", "a-3"]);
    }

    #[test]
    fn many_repeated_headings_get_sequential_suffixes() {
        let markdown = "## Step\n\n".repeat(2_000);
        let blocks = parse_markdown(&markdown);
        let ids = heading_ids(&blocks);

        assert_eq!(ids.len(), 2_000);
        assert_eq!(ids[0], "step");
        assert_eq!(ids[1], "step-1");
        assert_eq!(ids[1_999], "step-1999");
        assert_eq!(ids.iter().collect::<HashSet<_>>().len(), 2_000);
    }

    #[test]
    fn duplicate_heading_ids_are_unique_across_nested_blocks() {
        let blocks = parse_markdown("## Note\n\n> ## Note\n");
        let MarkdownBlock::Blockquote { children, .. } = &blocks[1] else {
            panic!("expected blockquote");
        };

        assert_eq!(heading_ids(&blocks), ["note"]);
        assert_eq!(heading_ids(children), ["note-1"]);
    }

    #[test]
    fn heading_ids_are_unique_across_all_levels_in_document_order() {
        let blocks = parse_markdown("#### Note\n\n## Note\n\n###### Note\n\n### Note\n");

        assert_eq!(heading_ids(&blocks), ["note", "note-1", "note-2", "note-3"]);
    }

    #[test]
    fn parses_gfm_table_with_alignment() {
        let blocks = parse_markdown(
            "| Name | Size | Note |\n| :--- | :---: | ---: |\n| **a** | 1 | <b> |\n",
        );
        let [MarkdownBlock::Table { header, rows, .. }] = blocks.as_slice() else {
            panic!("expected one table, got {blocks:?}");
        };

        let aligns = header
            .iter()
            .map(|cell| cell.align.as_str())
            .collect::<Vec<_>>();
        assert_eq!(aligns, ["left", "center", "right"]);
        assert_eq!(header[0].content, [text("Name")]);
        assert_eq!(rows.len(), 1);
        assert_eq!(
            rows[0][0].content,
            [MarkdownInline::Strong(vec![text("a")])]
        );
        assert_eq!(rows[0][0].text, "a");
        assert_eq!(
            rows[0][2].content,
            [MarkdownInline::EscapedHtml("<b>".to_owned())]
        );
    }

    #[test]
    fn br_mode_converts_only_paragraph_soft_breaks() {
        let blocks = parse_markdown_with_options(
            ["First", "second", "", "- item", "  continuation"]
                .join("\n")
                .as_str(),
            MarkdownOptions {
                line_break_mode: LineBreakMode::Br,
                ..MarkdownOptions::default()
            },
        );

        assert!(matches!(
            &blocks[0],
            MarkdownBlock::Paragraph { content, .. }
                if *content == [text("First"), MarkdownInline::LineBreak, text("second")]
        ));
        assert!(matches!(
            &blocks[1],
            MarkdownBlock::List { items, .. }
                if matches!(
                    &items[0].children[0],
                    MarkdownBlock::TightText { content }
                        if *content
                            == [text("item"), MarkdownInline::SoftBreak, text("continuation")]
                )
        ));
    }

    #[test]
    fn wbr_mode_keeps_explicit_hard_breaks() {
        let blocks = parse_markdown_with_options(
            ["First  ", "second", "third"].join("\n").as_str(),
            MarkdownOptions {
                line_break_mode: LineBreakMode::Wbr,
                ..MarkdownOptions::default()
            },
        );

        assert!(matches!(
            &blocks[0],
            MarkdownBlock::Paragraph { content, .. }
                if *content == [
                    text("First"),
                    MarkdownInline::LineBreak,
                    text("second"),
                    MarkdownInline::WordBreak,
                    text("third"),
                ]
        ));
    }

    #[test]
    fn inline_urls_are_checked_before_they_reach_the_renderer() {
        let blocks = parse_markdown("[**a** `b`](javascript:x) ![*c*](i.png?x=1&y=2 \"t\")\n");

        assert_eq!(
            blocks,
            [MarkdownBlock::Paragraph {
                content: vec![
                    MarkdownInline::Link {
                        href: String::new(),
                        title: String::new(),
                        children: vec![
                            MarkdownInline::Strong(vec![text("a")]),
                            text(" "),
                            MarkdownInline::Code("b".to_owned()),
                        ],
                    },
                    text(" "),
                    MarkdownInline::Image {
                        src: "i.png?x=1&y=2".to_owned(),
                        alt: "c".to_owned(),
                        title: "t".to_owned(),
                    },
                ],
                text: "a b c".to_owned(),
            }]
        );
    }

    #[test]
    fn plain_text_of_inlines_matches_the_block_text() {
        let markdown = "a *b **c*** [d `e`](u) ![f *g*](i.png) <b>h</b>\ni  \nj\n";
        for line_break_mode in [LineBreakMode::Markdown, LineBreakMode::Wbr] {
            let blocks = parse_markdown_with_options(
                markdown,
                MarkdownOptions {
                    line_break_mode,
                    ..MarkdownOptions::default()
                },
            );
            let [MarkdownBlock::Paragraph { content, text }] = blocks.as_slice() else {
                panic!("expected one paragraph, got {blocks:?}");
            };

            assert_eq!(text, "a b c d e f g h i j");
            assert_eq!(&plain_text(content), text);
        }
    }

    #[test]
    fn raw_inline_html_is_escaped_unless_allowed() {
        let content = |allow_raw_html| {
            let mut blocks = parse_markdown_with_options(
                "a <b>\n",
                MarkdownOptions {
                    allow_raw_html,
                    ..MarkdownOptions::default()
                },
            );
            match blocks.remove(0) {
                MarkdownBlock::Paragraph { content, .. } => content,
                block => panic!("expected a paragraph, got {block:?}"),
            }
        };

        assert_eq!(
            content(false),
            [text("a "), MarkdownInline::EscapedHtml("<b>".to_owned())]
        );
        assert_eq!(
            content(true),
            [text("a "), MarkdownInline::Html("<b>".to_owned())]
        );
    }
}
