use serde_json::json;

use crate::{
    Diagnostic, DiagnosticSource, INVALID_DIAGRAM_IMAGE, MarkdownBlock, ThemePackage,
    diagram::{DEFAULT_DIAGRAM_ALT, DiagramImage, find_diagram_image},
    markdown::{
        MERMAID_LANGUAGE, MarkdownInline, MarkdownListItem, MarkdownTableCell, escape_html,
        plain_text, safe_url,
    },
    template::{render_template, render_template_source},
    theme_validation::template_values,
};

/// Inputs shared by every block in one render pass.
#[derive(Clone, Copy)]
struct RenderContext<'a> {
    theme: Option<&'a ThemePackage>,
    diagram_images: &'a [DiagramImage],
}

/// Themes for the parts of one table.
#[derive(Clone, Copy)]
struct TableThemes<'a> {
    /// Theme for `tr`, `th`, and `td`, or `None` when the table is built in.
    structure: Option<&'a ThemePackage>,
    /// Theme for the inline content of cells.
    inline: Option<&'a ThemePackage>,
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
            content,
            level,
            text,
        } => {
            let inner_html = render_inlines(content, theme, diagnostics);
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
            // `h4`-`h6` templates were added after `h1`-`h3`, so themes without
            // them use the built-in HTML and gain no warnings.
            if *level <= 3 {
                render_with_theme(theme, &key, &context, fallback, diagnostics)
            } else {
                render_with_optional_template(theme, &key, &context, fallback, diagnostics)
            }
        }
        MarkdownBlock::Paragraph { content, text } => {
            let inner_html = render_inlines(content, theme, diagnostics);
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
        MarkdownBlock::Blockquote { children } => {
            let inner_html = render_block_list(children, render_context, diagnostics);
            let fallback = wrap_block_html("blockquote", "", &inner_html);
            let context = json!({
                "inner_html": inner_html,
            });
            render_with_theme(theme, "blockquote", &context, fallback, diagnostics)
        }
        MarkdownBlock::List {
            ordered,
            start,
            items,
        } => {
            let template_key = if *ordered { "ol" } else { "ul" };
            let inner_html = render_list_items(items, render_context, diagnostics);
            let start_attr = if *ordered && *start != 1 {
                format!(" start=\"{start}\"")
            } else {
                String::new()
            };
            let fallback = wrap_block_html(template_key, &start_attr, &inner_html);
            let context = json!({
                "inner_html": inner_html,
                "ordered": *ordered,
                "start": *start,
            });
            render_with_theme(theme, template_key, &context, fallback, diagnostics)
        }
        MarkdownBlock::Table { header, rows } => {
            // Without a `table` template the whole table is built in, so rows and
            // cells ignore the theme and add no missing-template warnings of
            // their own. The lookup below still reports `table`.
            let themes = TableThemes {
                structure: theme.filter(|theme| theme.templates.contains_key("table")),
                inline: theme,
            };
            let inner_html = render_table_sections(header, rows, themes, diagnostics);
            let fallback = wrap_block_html("table", "", &inner_html);
            let context = json!({
                "inner_html": inner_html,
            });
            render_with_theme(theme, "table", &context, fallback, diagnostics)
        }
        MarkdownBlock::ThematicBreak => {
            render_with_optional_template(theme, "hr", &json!({}), "<hr />".to_owned(), diagnostics)
        }
        MarkdownBlock::TightText { content } => render_inlines(content, theme, diagnostics),
        MarkdownBlock::Html { html } => html.clone(),
    }
}

/// Renders the `<thead>` and `<tbody>` sections of a table.
///
/// Renders inline content. `a`, `img`, `strong`, `em`, and `code` use the theme's
/// template when it has one, so an element's `inner_html` can hold other
/// templated elements.
fn render_inlines(
    inlines: &[MarkdownInline],
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    inlines
        .iter()
        .map(|inline| render_inline(inline, theme, diagnostics))
        .collect()
}

fn render_inline(
    inline: &MarkdownInline,
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    match inline {
        MarkdownInline::Text(text) | MarkdownInline::EscapedHtml(text) => escape_html(text),
        MarkdownInline::Code(code) => {
            let inner_html = escape_html(code);
            render_inline_element(
                theme,
                "code",
                format!("<code>{inner_html}</code>"),
                || json!({ "text": code, "inner_html": inner_html }),
                diagnostics,
            )
        }
        MarkdownInline::Emphasis(children) => {
            render_styled_text("em", children, theme, diagnostics)
        }
        MarkdownInline::Strong(children) => {
            render_styled_text("strong", children, theme, diagnostics)
        }
        MarkdownInline::Link {
            href,
            title,
            children,
        } => {
            let inner_html = render_inlines(children, theme, diagnostics);
            render_inline_element(
                theme,
                "a",
                format!(
                    "<a href=\"{}\"{}>{inner_html}</a>",
                    escape_html(href),
                    title_attr(title)
                ),
                || {
                    json!({
                        "href": href,
                        "title": title,
                        "text": plain_text(children),
                        "inner_html": inner_html,
                    })
                },
                diagnostics,
            )
        }
        MarkdownInline::Image { src, alt, title } => render_inline_element(
            theme,
            "img",
            format!(
                "<img src=\"{}\" alt=\"{}\"{} />",
                escape_html(src),
                escape_html(alt),
                title_attr(title)
            ),
            || json!({ "src": src, "alt": alt, "title": title }),
            diagnostics,
        ),
        MarkdownInline::SoftBreak => "\n".to_owned(),
        MarkdownInline::LineBreak => "<br />\n".to_owned(),
        MarkdownInline::WordBreak => "<wbr />".to_owned(),
        MarkdownInline::Html(html) => html.clone(),
    }
}

/// Renders `em` and `strong`, whose template key is also their built-in tag.
fn render_styled_text(
    tag: &str,
    children: &[MarkdownInline],
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let inner_html = render_inlines(children, theme, diagnostics);
    render_inline_element(
        theme,
        tag,
        format!("<{tag}>{inner_html}</{tag}>"),
        || json!({ "text": plain_text(children), "inner_html": inner_html }),
        diagnostics,
    )
}

/// Renders one inline element with its optional template. The context is only
/// built when the theme has the template, because most themes have none and
/// inline elements are frequent.
fn render_inline_element(
    theme: Option<&ThemePackage>,
    template_key: &str,
    fallback_html: String,
    context: impl FnOnce() -> serde_json::Value,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let Some((theme, template)) =
        theme.and_then(|theme| Some((theme, theme.templates.get(template_key)?)))
    else {
        return fallback_html;
    };
    let context = context();
    debug_assert_documented_values(template_key, &context);
    // Template files usually end with a newline, which would show up as a space
    // in the middle of the text. Line breaks in the content itself are kept.
    render_template_source(
        theme,
        template.trim_end_matches(['\r', '\n']),
        template_key,
        &context,
        fallback_html,
        diagnostics,
    )
}

fn title_attr(title: &str) -> String {
    if title.is_empty() {
        String::new()
    } else {
        format!(" title=\"{}\"", escape_html(title))
    }
}

/// `thead` and `tbody` are fixed renderer wrappers, not theme templates:
/// themes control table structure through `table`, `tr`, `th`, and `td`.
fn render_table_sections(
    header: &[MarkdownTableCell],
    rows: &[Vec<MarkdownTableCell>],
    themes: TableThemes<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let header_row = render_table_row(header, "th", themes, diagnostics);
    let mut sections = vec![wrap_block_html("thead", "", &header_row)];

    if !rows.is_empty() {
        let body_rows = rows
            .iter()
            .map(|row| render_table_row(row, "td", themes, diagnostics))
            .collect::<Vec<_>>()
            .join("\n");
        sections.push(wrap_block_html("tbody", "", &body_rows));
    }

    sections.join("\n")
}

/// Wraps rendered children in a built-in container element, one per line.
fn wrap_block_html(tag: &str, attrs: &str, inner_html: &str) -> String {
    if inner_html.is_empty() {
        return format!("<{tag}{attrs}>\n</{tag}>");
    }
    format!("<{tag}{attrs}>\n{inner_html}\n</{tag}>")
}

fn render_table_row(
    cells: &[MarkdownTableCell],
    cell_template_key: &str,
    themes: TableThemes<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let inner_html = cells
        .iter()
        .map(|cell| render_table_cell(cell, cell_template_key, themes, diagnostics))
        .collect::<Vec<_>>()
        .join("\n");
    let fallback = wrap_block_html("tr", "", &inner_html);
    let context = json!({
        "inner_html": inner_html,
    });
    render_with_theme(themes.structure, "tr", &context, fallback, diagnostics)
        .trim_end()
        .to_owned()
}

fn render_table_cell(
    cell: &MarkdownTableCell,
    template_key: &str,
    themes: TableThemes<'_>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let align_attr = if cell.align.is_empty() {
        String::new()
    } else {
        format!(" align=\"{}\"", escape_html(&cell.align))
    };
    let inner_html = render_inlines(&cell.content, themes.inline, diagnostics);
    let fallback = format!("<{template_key}{align_attr}>{inner_html}</{template_key}>");
    let context = json!({
        "align": cell.align,
        "inner_html": inner_html,
        "text": cell.text,
    });
    render_with_theme(
        themes.structure,
        template_key,
        &context,
        fallback,
        diagnostics,
    )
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
    let fallback = list_item_fallback(&item.children, &inner_html);
    let context = json!({
        "inner_html": inner_html,
    });
    render_with_theme(render_context.theme, "li", &context, fallback, diagnostics)
}

/// Builds a `<li>` around rendered children. Tight text sits directly against
/// the tags, as in CommonMark output; any other block gets its own line.
fn list_item_fallback(children: &[MarkdownBlock], inner_html: &str) -> String {
    let line_break = |child: Option<&MarkdownBlock>| match child {
        None | Some(MarkdownBlock::TightText { .. }) => "",
        Some(_) => "\n",
    };
    format!(
        "<li>{}{inner_html}{}</li>",
        line_break(children.first()),
        line_break(children.last())
    )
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
        let context = json!({
            "code": code,
            "src": src,
            "alt": alt,
            "width": image.width,
            "height": image.height,
        });
        return render_with_optional_template(
            theme,
            MERMAID_IMAGE_TEMPLATE,
            &context,
            fallback,
            diagnostics,
        );
    }

    match theme.filter(|theme| theme.templates.contains_key(MERMAID_TEMPLATE)) {
        Some(theme) => {
            let context = json!({ "code": code });
            render_with_theme(
                Some(theme),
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

/// Like [`render_with_theme`], but a theme without the template uses the
/// fallback without a missing-template warning.
fn render_with_optional_template(
    theme: Option<&ThemePackage>,
    template_key: &str,
    context: &serde_json::Value,
    fallback_html: String,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let theme = theme.filter(|theme| theme.templates.contains_key(template_key));
    render_with_theme(theme, template_key, context, fallback_html, diagnostics)
}

/// Theme validation relies on the listed values, so they must not get outdated.
fn debug_assert_documented_values(template_key: &str, context: &serde_json::Value) {
    debug_assert!(
        context.as_object().is_some_and(|context| {
            template_values(template_key).is_some_and(|values| {
                values.len() == context.len()
                    && values.iter().all(|value| context.contains_key(*value))
            })
        }),
        "the values of template '{template_key}' differ from TEMPLATE_VALUES"
    );
}

fn render_with_theme(
    theme: Option<&ThemePackage>,
    template_key: &str,
    context: &serde_json::Value,
    fallback_html: String,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    match theme {
        Some(theme) => {
            debug_assert_documented_values(template_key, context);
            render_template(theme, template_key, context, fallback_html, diagnostics)
        }
        None => fallback_html,
    }
}
