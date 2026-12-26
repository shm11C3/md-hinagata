use std::fmt;
use std::ops::Range;

use serde::Serialize;
use serde_json::Value;

use crate::{
    Diagnostic, DiagnosticRange, DiagnosticSource, MISSING_TEMPLATE, TEMPLATE_RENDER_ERROR,
    ThemePackage, markdown::escape_html,
};

const RAW_TEMPLATE_VALUES: &[&str] = &["inner_html"];

/// Longest part of a template that an error message quotes.
const MAX_QUOTED_CHARACTERS: usize = 40;

/// Why a template could not be rendered. Quoted names and syntax come from the
/// template, never from the context.
#[derive(Debug, Clone, PartialEq, Eq)]
enum TemplateErrorReason {
    UnclosedEscapedInsertion,
    UnclosedRawInsertion,
    EmptyName,
    InvalidName(String),
    UnsupportedSyntax(String),
    UnknownValue(String),
    RawInsertionNotAllowed(String),
    NonScalarValue(String),
}

impl fmt::Display for TemplateErrorReason {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnclosedEscapedInsertion => formatter.write_str("unclosed escaped interpolation"),
            Self::UnclosedRawInsertion => formatter.write_str("unclosed raw interpolation"),
            Self::EmptyName => formatter.write_str("empty template value name"),
            Self::InvalidName(name) => write!(
                formatter,
                "invalid template value name '{}'.",
                shorten(name)
            ),
            Self::UnsupportedSyntax(syntax) => write!(
                formatter,
                "unsupported template syntax '{}'.",
                shorten(syntax)
            ),
            Self::UnknownValue(name) => {
                write!(formatter, "unknown template value '{}'.", shorten(name))
            }
            Self::RawInsertionNotAllowed(name) => write!(
                formatter,
                "raw insertion is not allowed for '{}'.",
                shorten(name)
            ),
            Self::NonScalarValue(name) => {
                write!(
                    formatter,
                    "template value '{}' is not scalar.",
                    shorten(name)
                )
            }
        }
    }
}

/// A forgotten closing delimiter can make a name span much of the template, so
/// messages quote only the start of its first line.
fn shorten(text: &str) -> String {
    let line = text.lines().next().unwrap_or_default();
    let quoted: String = line.chars().take(MAX_QUOTED_CHARACTERS).collect();
    if quoted.len() == text.len() {
        quoted
    } else {
        format!("{}…", quoted.trim_end())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TemplateError {
    reason: TemplateErrorReason,
    /// Byte range in the template: the whole insertion, or only its opening
    /// delimiter when it is not closed.
    span: Range<usize>,
}

pub fn render_template<T>(
    theme: &ThemePackage,
    template_key: &str,
    context: &T,
    fallback_html: String,
    diagnostics: &mut Vec<Diagnostic>,
) -> String
where
    T: Serialize,
{
    let Some(template) = theme.templates.get(template_key) else {
        diagnostics.push(
            Diagnostic::warning(
                MISSING_TEMPLATE,
                format!("Template '{template_key}' is missing."),
            )
            .with_source(DiagnosticSource::Template),
        );
        return fallback_html;
    };

    render_template_source(
        theme,
        template,
        template_key,
        context,
        fallback_html,
        diagnostics,
    )
}

/// Renders `template`, which the caller took from the theme under `template_key`.
pub fn render_template_source<T>(
    theme: &ThemePackage,
    template: &str,
    template_key: &str,
    context: &T,
    fallback_html: String,
    diagnostics: &mut Vec<Diagnostic>,
) -> String
where
    T: Serialize,
{
    let context = match serde_json::to_value(context) {
        Ok(context) => context,
        Err(_) => {
            diagnostics.push(render_error(
                theme,
                template_key,
                "context could not be serialized",
            ));
            return fallback_html;
        }
    };

    match render_interpolation(template, &context) {
        Ok(html) => html,
        Err(error) => {
            diagnostics.push(
                render_error(theme, template_key, error.reason)
                    .with_range(diagnostic_range(template, error.span)),
            );
            fallback_html
        }
    }
}

fn render_error(theme: &ThemePackage, template_key: &str, reason: impl fmt::Display) -> Diagnostic {
    let file = theme
        .manifest
        .as_ref()
        .and_then(|manifest| manifest.templates.get(template_key));
    Diagnostic::error(
        TEMPLATE_RENDER_ERROR,
        format!("Failed to render template '{template_key}': {reason}"),
    )
    .with_source(DiagnosticSource::Template)
    .with_file(file.cloned())
}

fn diagnostic_range(template: &str, span: Range<usize>) -> DiagnosticRange {
    let (start_line, start_column) = line_and_column(template, span.start);
    let (end_line, end_column) = line_and_column(template, span.end);
    DiagnosticRange {
        start_line,
        start_column,
        end_line,
        end_column,
    }
}

/// One-based position of a byte offset. Columns count UTF-16 code units.
fn line_and_column(template: &str, offset: usize) -> (u32, u32) {
    let before = &template[..offset];
    let line_start = before.rfind('\n').map_or(0, |newline| newline + 1);
    let line = before.matches('\n').count() + 1;
    let column = before[line_start..].encode_utf16().count() + 1;
    (
        u32::try_from(line).unwrap_or(u32::MAX),
        u32::try_from(column).unwrap_or(u32::MAX),
    )
}

fn render_interpolation(template: &str, context: &Value) -> Result<String, TemplateError> {
    let mut output = String::with_capacity(template.len());
    let mut index = 0;

    while index < template.len() {
        let remaining = &template[index..];

        if remaining.starts_with("\\{{{") {
            output.push_str("{{{");
            index += "\\{{{".len();
            continue;
        }

        if remaining.starts_with("\\{{") {
            output.push_str("{{");
            index += "\\{{".len();
            continue;
        }

        if remaining.starts_with("{{{") {
            let (token, span) = read_insertion(
                template,
                index,
                "{{{",
                "}}}",
                TemplateErrorReason::UnclosedRawInsertion,
            )?;
            index = span.end;
            let value = resolve_raw_value(token, context)
                .map_err(|reason| TemplateError { reason, span })?;
            output.push_str(&value);
            continue;
        }

        if remaining.starts_with("{{") {
            let (token, span) = read_insertion(
                template,
                index,
                "{{",
                "}}",
                TemplateErrorReason::UnclosedEscapedInsertion,
            )?;
            index = span.end;
            let value =
                resolve_value(token, context).map_err(|reason| TemplateError { reason, span })?;
            output.push_str(&escape_html(&value));
            continue;
        }

        let Some(character) = remaining.chars().next() else {
            break;
        };
        output.push(character);
        index += character.len_utf8();
    }

    Ok(output)
}

/// Reads the insertion at `start`: the text between the delimiters, and the
/// span including them.
fn read_insertion<'a>(
    template: &'a str,
    start: usize,
    open: &str,
    close: &str,
    unclosed: TemplateErrorReason,
) -> Result<(&'a str, Range<usize>), TemplateError> {
    let token_start = start + open.len();
    let Some(length) = template[token_start..].find(close) else {
        return Err(TemplateError {
            reason: unclosed,
            span: start..token_start,
        });
    };
    let token_end = token_start + length;
    Ok((
        &template[token_start..token_end],
        start..token_end + close.len(),
    ))
}

fn resolve_raw_value(token: &str, context: &Value) -> Result<String, TemplateErrorReason> {
    let value_name = parse_value_name(token)?;
    let value = lookup_value(context, value_name)?;
    if !RAW_TEMPLATE_VALUES.contains(&value_name) {
        return Err(TemplateErrorReason::RawInsertionNotAllowed(
            value_name.to_owned(),
        ));
    }
    template_value_to_string(value, value_name)
}

fn resolve_value(token: &str, context: &Value) -> Result<String, TemplateErrorReason> {
    let value_name = parse_value_name(token)?;
    template_value_to_string(lookup_value(context, value_name)?, value_name)
}

fn parse_value_name(token: &str) -> Result<&str, TemplateErrorReason> {
    let name = token.trim();

    if name.is_empty() {
        return Err(TemplateErrorReason::EmptyName);
    }

    if is_identifier(name) {
        return Ok(name);
    }

    if is_unsupported_template_construct(name) {
        return Err(TemplateErrorReason::UnsupportedSyntax(name.to_owned()));
    }

    Err(TemplateErrorReason::InvalidName(name.to_owned()))
}

fn is_identifier(name: &str) -> bool {
    let mut characters = name.chars();
    let Some(first) = characters.next() else {
        return false;
    };

    (first == '_' || first.is_ascii_alphabetic())
        && characters.all(|character| character == '_' || character.is_ascii_alphanumeric())
}

fn is_unsupported_template_construct(name: &str) -> bool {
    matches!(
        name.as_bytes().first(),
        Some(b'#' | b'/' | b'^' | b'>' | b'!' | b'&')
    )
}

fn lookup_value<'a>(
    context: &'a Value,
    value_name: &str,
) -> Result<&'a Value, TemplateErrorReason> {
    context
        .get(value_name)
        .ok_or_else(|| TemplateErrorReason::UnknownValue(value_name.to_owned()))
}

fn template_value_to_string(
    value: &Value,
    value_name: &str,
) -> Result<String, TemplateErrorReason> {
    match value {
        Value::String(value) => Ok(value.clone()),
        Value::Number(value) => Ok(value.to_string()),
        Value::Bool(value) => Ok(value.to_string()),
        Value::Null => Ok(String::new()),
        Value::Array(_) | Value::Object(_) => {
            Err(TemplateErrorReason::NonScalarValue(value_name.to_owned()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn renders_escaped_and_raw_insertions() {
        let context = json!({
            "text": "5 > 3 & \"ok\"",
            "inner_html": "<strong>Ready</strong>",
        });

        let html = render_interpolation("<p>{{ text }} {{{ inner_html }}}</p>", &context)
            .expect("template should render");

        assert_eq!(
            html,
            "<p>5 &gt; 3 &amp; &quot;ok&quot; <strong>Ready</strong></p>",
        );
    }

    #[test]
    fn renders_literal_interpolation_delimiters() {
        let context = json!({});

        let html = render_interpolation(r"<p>Use \{{name}} and \{{{raw}}}.</p>", &context)
            .expect("template should render");

        assert_eq!(html, "<p>Use {{name}} and {{{raw}}}.</p>");
    }

    #[test]
    fn renders_templates_without_interpolation() {
        let context = json!({});

        let html = render_interpolation("<hr class=\"section-break\" />", &context)
            .expect("literal template should render");

        assert_eq!(html, "<hr class=\"section-break\" />");
    }

    #[test]
    fn preserves_closing_delimiters_in_plain_text() {
        let context = json!({});

        let html =
            render_interpolation("<p>Plain }} and }}} text.</p>", &context).expect("plain text");

        assert_eq!(html, "<p>Plain }} and }}} text.</p>");
    }

    #[test]
    fn renders_compat_raw_value_as_escaped_insertion() {
        let context = json!({ "raw": "<script>alert('x')</script>" });

        let html = render_interpolation("<code>{{ raw }}</code>", &context)
            .expect("raw should remain available as escaped insertion");

        assert_eq!(
            html,
            "<code>&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;</code>",
        );
    }

    #[test]
    fn does_not_reinterpret_inserted_template_delimiters() {
        let context = json!({
            "code": "ignored",
            "inner_html": "{{code}} {{{inner_html}}}",
        });

        let html = render_interpolation("<section>{{{ inner_html }}}</section>", &context)
            .expect("inserted values should not be scanned again");

        assert_eq!(html, "<section>{{code}} {{{inner_html}}}</section>");
    }

    #[test]
    fn renders_multibyte_template_and_values() {
        let context = json!({
            "text": "こんにちは & 🧪",
            "inner_html": "<span>本文 🎌</span>",
        });

        let html = render_interpolation("<p>日本語 {{ text }} {{{ inner_html }}} 🎌</p>", &context)
            .expect("multi-byte template and values should render");

        assert_eq!(
            html,
            "<p>日本語 こんにちは &amp; 🧪 <span>本文 🎌</span> 🎌</p>",
        );
    }

    #[test]
    fn renders_scalar_values() {
        let context = json!({
            "level": 2,
            "ordered": true,
        });

        let html = render_interpolation("<p>{{level}}/{{ ordered }}</p>", &context)
            .expect("scalar values should render");

        assert_eq!(html, "<p>2/true</p>");
    }

    #[test]
    fn rejects_unknown_values() {
        let context = json!({ "text": "Body" });

        let error = render_interpolation("<p>{{titel}}</p>", &context).expect_err("should fail");

        assert_eq!(error.reason.to_string(), "unknown template value 'titel'.");
    }

    #[test]
    fn rejects_non_allowlisted_raw_insertions() {
        let context = json!({ "text": "Body" });

        let error = render_interpolation("<p>{{{ text }}}</p>", &context).expect_err("should fail");

        assert_eq!(
            error.reason.to_string(),
            "raw insertion is not allowed for 'text'."
        );
    }

    #[test]
    fn rejects_empty_value_names() {
        let context = json!({});

        let escaped_error =
            render_interpolation("<p>{{ }}</p>", &context).expect_err("should fail");
        let raw_error = render_interpolation("<p>{{{ }}}</p>", &context).expect_err("should fail");

        assert_eq!(
            escaped_error.reason.to_string(),
            "empty template value name"
        );
        assert_eq!(raw_error.reason.to_string(), "empty template value name");
    }

    #[test]
    fn rejects_raw_value_as_raw_insertion() {
        let context = json!({ "raw": "<script>alert('x')</script>" });

        let error =
            render_interpolation("<code>{{{ raw }}}</code>", &context).expect_err("should fail");

        assert_eq!(
            error.reason.to_string(),
            "raw insertion is not allowed for 'raw'."
        );
    }

    #[test]
    fn rejects_unsupported_template_constructs() {
        let context = json!({ "text": "Body" });

        let error = render_interpolation("<p>{{#if text}}{{text}}{{/if}}</p>", &context)
            .expect_err("should fail");

        assert_eq!(
            error.reason.to_string(),
            "unsupported template syntax '#if text'."
        );
    }

    #[test]
    fn rejects_invalid_path_expressions() {
        let context = json!({ "foo": { "bar": "Body" } });

        let error = render_interpolation("<p>{{foo.bar}}</p>", &context).expect_err("should fail");

        assert_eq!(
            error.reason.to_string(),
            "invalid template value name 'foo.bar'."
        );
    }

    #[test]
    fn rejects_non_scalar_values() {
        let context = json!({
            "items": ["first"],
            "meta": { "title": "Body" },
        });

        let array_error =
            render_interpolation("<p>{{items}}</p>", &context).expect_err("should fail");
        let object_error =
            render_interpolation("<p>{{meta}}</p>", &context).expect_err("should fail");

        assert_eq!(
            array_error.reason.to_string(),
            "template value 'items' is not scalar."
        );
        assert_eq!(
            object_error.reason.to_string(),
            "template value 'meta' is not scalar."
        );
    }

    #[test]
    fn rejects_unclosed_interpolations() {
        let context = json!({ "text": "Body", "inner_html": "Body" });

        let escaped_error =
            render_interpolation("<p>{{text</p>", &context).expect_err("should fail");
        let raw_error =
            render_interpolation("<p>{{{inner_html</p>", &context).expect_err("should fail");

        assert_eq!(
            escaped_error.reason.to_string(),
            "unclosed escaped interpolation"
        );
        assert_eq!(raw_error.reason.to_string(), "unclosed raw interpolation");
    }

    /// Renders `template` and returns the start and end of the reported range.
    fn error_position(template: &str) -> ((u32, u32), (u32, u32)) {
        let context = json!({ "text": "Body", "items": [], "inner_html": "Body" });
        let error = render_interpolation(template, &context).expect_err("should fail");
        let range = diagnostic_range(template, error.span);
        (
            (range.start_line, range.start_column),
            (range.end_line, range.end_column),
        )
    }

    #[test]
    fn locates_errors_in_the_template() {
        for (template, start, end) in [
            // Escaped insertions.
            ("{{titel}}", (1, 1), (1, 10)),
            ("<p>\n  {{ titel }}</p>", (2, 3), (2, 14)),
            ("<p>\r\n{{items}}</p>", (2, 1), (2, 10)),
            ("{{text}}\n{{foo.bar}}", (2, 1), (2, 12)),
            ("<p>{{\n  text\n  text\n}}</p>", (1, 4), (4, 3)),
            // Raw insertions.
            ("<p>\n{{{ text }}}</p>", (2, 1), (2, 13)),
            ("{{{inner_html}}}{{{ }}}", (1, 17), (1, 24)),
            // After literal delimiters, which are one character longer in the
            // template than in the output.
            (r"\{{name}} {{titel}}", (1, 11), (1, 20)),
            (r"\{{{raw}}} {{{text}}}", (1, 12), (1, 22)),
            // Unclosed insertions point to the opening delimiter.
            ("<p>\n  {{text</p>\n", (2, 3), (2, 5)),
            ("<p>\n  {{{inner_html}}</p>\n", (2, 3), (2, 6)),
            // Unsupported constructs.
            ("<p>\n{{#if text}}{{/if}}</p>", (2, 1), (2, 13)),
            ("{{> partial}}", (1, 1), (1, 14)),
        ] {
            assert_eq!(error_position(template), (start, end), "{template:?}");
        }
    }

    #[test]
    fn counts_columns_in_utf16_code_units() {
        // "日本語" is three code units and "🧪" is two.
        assert_eq!(error_position("日本語🧪{{titel}}"), ((1, 6), (1, 15)));
        assert_eq!(error_position("🎌\n🧪{{ 名前🧪 }}"), ((2, 3), (2, 13)));
        assert_eq!(error_position("日本\n語{{{ 名前"), ((2, 2), (2, 5)));
    }

    #[test]
    fn quotes_only_a_short_part_of_the_template() {
        let context = json!({});
        let message = |template: &str| {
            render_interpolation(template, &context)
                .expect_err("should fail")
                .reason
                .to_string()
        };

        assert_eq!(
            message("{{text</p>\n<p>secret</p>\n{{text}}"),
            "invalid template value name 'text</p>…'.",
        );
        assert_eq!(
            message(&format!("{{{{{}}}}}", "日".repeat(41))),
            format!("invalid template value name '{}…'.", "日".repeat(40)),
        );
        assert_eq!(
            message(&format!("{{{{{}}}}}", "日".repeat(40))),
            format!("invalid template value name '{}'.", "日".repeat(40)),
        );
    }
}
