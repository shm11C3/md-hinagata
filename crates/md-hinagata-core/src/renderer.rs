use serde_json::json;

use crate::{
    Diagnostic, MarkdownBlock, ThemePackage,
    markdown::{MarkdownListItem, MarkdownTableCell, escape_html},
    template::render_template,
};

pub fn render_blocks(
    blocks: &[MarkdownBlock],
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    blocks
        .iter()
        .map(|block| render_block(block, theme, diagnostics))
        .map(|html| html.trim_end().to_owned())
        .collect::<Vec<_>>()
        .join("\n")
}

fn render_block(
    block: &MarkdownBlock,
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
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
            let class_attr = if lang.is_empty() {
                String::new()
            } else {
                format!(" class=\"language-{}\"", escape_html(lang))
            };
            let fallback = format!(
                "<pre><code{}>{}</code></pre>",
                class_attr,
                escape_html(code)
            );
            let context = json!({
                "code": code,
                "lang": lang,
                "raw": code,
            });
            render_with_theme(theme, "codeblock", &context, fallback, diagnostics)
        }
        MarkdownBlock::Blockquote {
            children,
            fallback_html,
        } => {
            let inner_html = render_blocks(children, theme, diagnostics);
            let context = json!({
                "inner_html": inner_html,
            });
            render_with_theme(
                theme,
                "blockquote",
                &context,
                fallback_html.clone(),
                diagnostics,
            )
        }
        MarkdownBlock::List {
            ordered,
            start,
            items,
            fallback_html,
        } => {
            let template_key = if *ordered { "ol" } else { "ul" };
            let inner_html = render_list_items(items, theme, diagnostics);
            let context = json!({
                "inner_html": inner_html,
                "ordered": *ordered,
                "start": *start,
            });
            render_with_theme(
                theme,
                template_key,
                &context,
                fallback_html.clone(),
                diagnostics,
            )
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
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    items
        .iter()
        .map(|item| render_list_item(item, theme, diagnostics))
        .map(|html| html.trim_end().to_owned())
        .collect::<Vec<_>>()
        .join("\n")
}

fn render_list_item(
    item: &MarkdownListItem,
    theme: Option<&ThemePackage>,
    diagnostics: &mut Vec<Diagnostic>,
) -> String {
    let inner_html = render_blocks(&item.children, theme, diagnostics);
    let context = json!({
        "inner_html": inner_html,
    });
    render_with_theme(
        theme,
        "li",
        &context,
        item.fallback_html.clone(),
        diagnostics,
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
