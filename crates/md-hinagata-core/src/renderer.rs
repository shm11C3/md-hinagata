use serde_json::json;

use crate::{
    Diagnostic, DiagnosticSource, INVALID_DIAGRAM_IMAGE, MarkdownBlock, ThemePackage,
    diagram::{DEFAULT_DIAGRAM_ALT, DiagramImage, find_diagram_image},
    markdown::{MERMAID_LANGUAGE, MarkdownListItem, MarkdownTableCell, escape_html, safe_url},
    template::render_template,
};

/// Inputs shared by every block in one render pass.
#[derive(Clone, Copy)]
struct RenderContext<'a> {
    theme: Option<&'a ThemePackage>,
    diagram_images: &'a [DiagramImage],
}

pub fn render_blocks(
    blocks: &[MarkdownBlock],
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    render_blocks_with_diagram_images(blocks, theme, &[], diagnostics)
}

/// Renders blocks, using `diagram_images` for diagram blocks whose index and
/// source match an image.
pub fn render_blocks_with_diagram_images(
    blocks: &[MarkdownBlock],
    theme: Option<&ThemePackage>,
    diagram_images: &[DiagramImage],
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    render_block_list(
        blocks,
        RenderContext {
            theme,
            diagram_images,
        },
        diagnostics,
    )
}

fn render_block_list(
    blocks: &[MarkdownBlock],
    context: RenderContext<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    blocks
        .iter()
        .map(|block| render_block(block, context, diagnostics))
        .map(|html| html.trim_end().to_owned())
        .collect::<Vec<_>>()
        .join("\n")
}

fn render_block(
    block: &MarkdownBlock,
    render_context: RenderContext<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let theme = render_context.theme;
    match block {
        MarkdownBlock::Heading {
            id,
            inner_html,
            level,
            text,
        } => {
            let key = format!("h{level}");
            let fallback = format!(
                "<h{level} id=\"{}\">{}</h{level}>",
                escape_html(id),
                inner_html
            );
            let context = json!({
                "id": id,
                "inner_html": inner_html,
                "level": level,
                "text": text,
            });
            render_with_theme(theme, &key, &context, fallback, diagnostics)
        }
        MarkdownBlock::Paragraph { inner_html, text } => {
            let fallback = format!("<p>{inner_html}</p>");
            let context = json!({
                "inner_html": inner_html,
                "text": text,
            });
            render_with_theme(theme, "p", &context, fallback, diagnostics)
        }
        MarkdownBlock::CodeBlock { code, lang } => {
            render_code_block(code, lang, theme, diagnostics)
        }
        MarkdownBlock::Mermaid { index, code } => {
            render_mermaid(*index, code, render_context, diagnostics)
        }
        MarkdownBlock::Blockquote {
            children,
            fallback_html,
        } => {
            let inner_html = render_block_list(children, render_context, diagnostics);
            let fallback = if uses_diagram_image(children, render_context.diagram_images) {
                format!("<blockquote>\n{inner_html}\n</blockquote>")
            } else {
                fallback_html.clone()
            };
            let context = json!({
                "inner_html": inner_html,
            });
            render_with_theme(theme, "blockquote", &context, fallback, diagnostics)
        }
        MarkdownBlock::List {
            ordered,
            start,
            items,
            fallback_html,
        } => {
            let template_key = if *ordered { "ol" } else { "ul" };
            let inner_html = render_list_items(items, render_context, diagnostics);
            let uses_image = items
                .iter()
                .any(|item| uses_diagram_image(&item.children, render_context.diagram_images));
            let fallback = if uses_image {
                let start_attr = if *ordered && *start != 1 {
                    format!(" start=\"{start}\"")
                } else {
                    String::new()
                };
                format!("<{template_key}{start_attr}>\n{inner_html}\n</{template_key}>")
            } else {
                fallback_html.clone()
            };
            let context = json!({
                "inner_html": inner_html,
                "ordered": *ordered,
                "start": *start,
            });
            render_with_theme(theme, template_key, &context, fallback, diagnostics)
        }
        MarkdownBlock::Table {
            header,
            rows,
            fallback_html,
        } => {
            let has_table_template =
                theme.is_some_and(|theme| theme.templates.contains_key("table"));
            // Without a `table` template the whole table uses `fallback_html`, so
            // rendering rows and cells would only add discarded output and extra
            // missing-template warnings. The lookup below still reports `table`.
            let inner_html = if has_table_template {
                render_table_sections(header, rows, theme, diagnostics)
            } else {
                String::new()
            };
            let context = json!({
                "inner_html": inner_html,
            });
            render_with_theme(theme, "table", &context, fallback_html.clone(), diagnostics)
        }
        MarkdownBlock::Html { html } => html.clone(),
    }
}

/// Renders the `<thead>` and `<tbody>` sections of a table.
///
/// `thead` and `tbody` are fixed renderer wrappers, not theme templates:
/// themes control table structure through `table`, `tr`, `th`, and `td`.
fn render_table_sections(
    header: &[MarkdownTableCell],
    rows: &[Vec<MarkdownTableCell>],
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let header_row = render_table_row(header, "th", theme, diagnostics);
    let mut sections = vec![wrap_table_section("thead", &header_row)];

    if !rows.is_empty() {
        let body_rows = rows
            .iter()
            .map(|row| render_table_row(row, "td", theme, diagnostics))
            .collect::<Vec<_>>()
            .join("\n");
        sections.push(wrap_table_section("tbody", &body_rows));
    }

    sections.join("\n")
}

fn wrap_table_section(tag: &str, inner_html: &str) -> String {
    format!("<{tag}>\n{inner_html}\n</{tag}>")
}

fn render_table_row(
    cells: &[MarkdownTableCell],
    cell_template_key: &str,
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let inner_html = cells
        .iter()
        .map(|cell| render_table_cell(cell, cell_template_key, theme, diagnostics))
        .collect::<Vec<_>>()
        .join("\n");
    let fallback = wrap_table_section("tr", &inner_html);
    let context = json!({
        "inner_html": inner_html,
    });
    render_with_theme(theme, "tr", &context, fallback, diagnostics)
        .trim_end()
        .to_owned()
}

fn render_table_cell(
    cell: &MarkdownTableCell,
    template_key: &str,
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let align_attr = if cell.align.is_empty() {
        String::new()
    } else {
        format!(" align=\"{}\"", escape_html(&cell.align))
    };
    let fallback = format!(
        "<{template_key}{align_attr}>{}</{template_key}>",
        cell.inner_html
    );
    let context = json!({
        "align": cell.align,
        "inner_html": cell.inner_html,
        "text": cell.text,
    });
    render_with_theme(theme, template_key, &context, fallback, diagnostics)
        .trim_end()
        .to_owned()
}

fn render_list_items(
    items: &[MarkdownListItem],
    render_context: RenderContext<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    items
        .iter()
        .map(|item| render_list_item(item, render_context, diagnostics))
        .map(|html| html.trim_end().to_owned())
        .collect::<Vec<_>>()
        .join("\n")
}

fn render_list_item(
    item: &MarkdownListItem,
    render_context: RenderContext<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let inner_html = render_block_list(&item.children, render_context, diagnostics);
    let fallback = if uses_diagram_image(&item.children, render_context.diagram_images) {
        format!("<li>\n{inner_html}\n</li>")
    } else {
        item.fallback_html.clone()
    };
    let context = json!({
        "inner_html": inner_html,
    });
    render_with_theme(render_context.theme, "li", &context, fallback, diagnostics)
}

/// Whether any diagram in `blocks`, including nested blocks, has a matching
/// image.
///
/// Container fallbacks normally reuse the parser's HTML, which still holds the
/// original code block. When a nested diagram has an image, the fallback is
/// built from the rendered children instead so the image is not discarded.
fn uses_diagram_image(blocks: &[MarkdownBlock], diagram_images: &[DiagramImage]) -> bool {
    if diagram_images.is_empty() {
        return false;
    }
    blocks.iter().any(|block| match block {
        MarkdownBlock::Mermaid { index, code } => {
            find_diagram_image(diagram_images, *index, code).is_some()
        }
        MarkdownBlock::Blockquote { children, .. } => uses_diagram_image(children, diagram_images),
        MarkdownBlock::List { items, .. } => items
            .iter()
            .any(|item| uses_diagram_image(&item.children, diagram_images)),
        _ => false,
    })
}

fn render_code_block(
    code: &str,
    lang: &str,
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let context = json!({
        "code": code,
        "lang": lang,
        "raw": code,
    });
    render_with_theme(
        theme,
        "codeblock",
        &context,
        code_block_fallback(code, lang),
        diagnostics,
    )
}

fn code_block_fallback(code: &str, lang: &str) -> String {
    let class_attr = if lang.is_empty() {
        String::new()
    } else {
        format!(" class=\"language-{}\"", escape_html(lang))
    };
    format!(
        "<pre><code{}>{}</code></pre>",
        class_attr,
        escape_html(code)
    )
}

/// Renders a mermaid block.
///
/// With a matching rendered image the block uses the `mermaid_image` template,
/// or a built-in `<img>` when the theme has none. Without an image it uses the
/// `mermaid` template, or renders as an ordinary `codeblock` when the theme has
/// none, so existing themes keep their output and gain no warnings.
fn render_mermaid(
    index: usize,
    code: &str,
    render_context: RenderContext<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let theme = render_context.theme;
    let image = find_diagram_image(render_context.diagram_images, index, code).and_then(|image| {
        let src = safe_url(&image.src).filter(|src| !src.is_empty());
        if src.is_none() {
            diagnostics.push(
                Diagnostic::warning(
                    INVALID_DIAGRAM_IMAGE,
                    format!(
                        "Diagram image {index} has an empty or unsupported src; rendering the diagram source instead."
                    ),
                )
                .with_source(DiagnosticSource::Renderer),
            );
        }
        Some((image, src?))
    });

    if let Some((image, src)) = image {
        let alt = image
            .alt
            .as_deref()
            .filter(|alt| !alt.is_empty())
            .unwrap_or(DEFAULT_DIAGRAM_ALT);
        let fallback = diagram_image_fallback(&src, alt, image.width, image.height);
        return match theme.filter(|theme| theme.templates.contains_key(MERMAID_IMAGE_TEMPLATE)) {
            Some(theme) => {
                let context = json!({
                    "code": code,
                    "src": src,
                    "alt": alt,
                    "width": image.width,
                    "height": image.height,
                });
                render_template(
                    theme,
                    MERMAID_IMAGE_TEMPLATE,
                    &context,
                    fallback,
                    diagnostics,
                )
            }
            None => fallback,
        };
    }

    match theme.filter(|theme| theme.templates.contains_key(MERMAID_TEMPLATE)) {
        Some(theme) => {
            let context = json!({ "code": code });
            render_template(
                theme,
                MERMAID_TEMPLATE,
                &context,
                code_block_fallback(code, MERMAID_LANGUAGE),
                diagnostics,
            )
        }
        None => render_code_block(code, MERMAID_LANGUAGE, theme, diagnostics),
    }
}

const MERMAID_TEMPLATE: &str = "mermaid";
const MERMAID_IMAGE_TEMPLATE: &str = "mermaid_image";

fn diagram_image_fallback(src: &str, alt: &str, width: Option<u32>, height: Option<u32>) -> String {
    let width_attr = width
        .map(|width| format!(" width=\"{width}\""))
        .unwrap_or_default();
    let height_attr = height
        .map(|height| format!(" height=\"{height}\""))
        .unwrap_or_default();
    format!(
        "<img src=\"{}\" alt=\"{}\"{width_attr}{height_attr} />",
        escape_html(src),
        escape_html(alt)
    )
}

fn render_with_theme(
    theme: Option<&ThemePackage>,
    template_key: &str,
    context: &serde_json::Value,
    fallback_html: String,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    match theme {
        Some(theme) => render_template(theme, template_key, context, fallback_html, diagnostics),
        None => fallback_html,
    }
}
