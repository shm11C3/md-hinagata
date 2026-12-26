use std::collections::BTreeSet;

use crate::{
    Diagnostic, DiagnosticSource, ThemePackage, UNKNOWN_TEMPLATE_KEY,
    template::template_diagnostics,
};

/// Every template key that the renderer uses, with the values it provides.
const TEMPLATE_VALUES: &[(&str, &[&str])] = &[
    ("h1", HEADING_VALUES),
    ("h2", HEADING_VALUES),
    ("h3", HEADING_VALUES),
    ("h4", HEADING_VALUES),
    ("h5", HEADING_VALUES),
    ("h6", HEADING_VALUES),
    ("p", TEXT_VALUES),
    ("hr", &[]),
    ("codeblock", &["code", "lang", "raw"]),
    ("blockquote", CONTAINER_VALUES),
    ("ul", LIST_VALUES),
    ("ol", LIST_VALUES),
    ("li", CONTAINER_VALUES),
    ("table", CONTAINER_VALUES),
    ("tr", CONTAINER_VALUES),
    ("th", CELL_VALUES),
    ("td", CELL_VALUES),
    ("a", &["href", "title", "text", "inner_html"]),
    ("img", &["src", "alt", "title"]),
    ("strong", TEXT_VALUES),
    ("em", TEXT_VALUES),
    ("code", TEXT_VALUES),
    ("mermaid", &["code"]),
    ("mermaid_image", &["code", "src", "alt", "width", "height"]),
];

const HEADING_VALUES: &[&str] = &["id", "inner_html", "level", "text"];
const TEXT_VALUES: &[&str] = &["inner_html", "text"];
const CONTAINER_VALUES: &[&str] = &["inner_html"];
const LIST_VALUES: &[&str] = &["inner_html", "ordered", "start"];
const CELL_VALUES: &[&str] = &["align", "inner_html", "text"];

/// The values that a template can insert, or `None` for a key that is never
/// rendered.
pub fn template_values(template_key: &str) -> Option<&'static [&'static str]> {
    TEMPLATE_VALUES
        .iter()
        .find(|(key, _)| *key == template_key)
        .map(|(_, values)| *values)
}

/// Checks a whole theme without a document: every error in every template, and
/// keys that no element uses. Missing templates are allowed, because they have
/// a built-in fallback.
pub fn validate_theme(theme: &ThemePackage) -> Vec<Diagnostic> {
    // A template file that could not be read is only in the manifest.
    let keys: BTreeSet<&String> = theme
        .manifest
        .iter()
        .flat_map(|manifest| manifest.templates.keys())
        .chain(theme.templates.keys())
        .collect();

    keys.into_iter()
        .flat_map(
            |key| match (template_values(key), theme.templates.get(key)) {
                (Some(values), Some(template)) => {
                    template_diagnostics(theme, key, template, values)
                }
                (Some(_), None) => Vec::new(),
                (None, _) => vec![
                    Diagnostic::warning(
                        UNKNOWN_TEMPLATE_KEY,
                        format!("Template key '{key}' is unknown, so its template is never used."),
                    )
                    .with_source(DiagnosticSource::Theme),
                ],
            },
        )
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::{
        DiagramImage, TransformOptions, TransformRequest,
        diagnostics::{DiagnosticRange, TEMPLATE_RENDER_ERROR},
        transform,
    };

    fn theme(templates: &[(&str, &str)]) -> ThemePackage {
        ThemePackage {
            id: "test".to_owned(),
            name: "Test".to_owned(),
            version: "0.1.0".to_owned(),
            source: None,
            css: None,
            templates: templates
                .iter()
                .map(|(key, template)| ((*key).to_owned(), (*template).to_owned()))
                .collect(),
            manifest: None,
        }
    }

    fn messages(theme: &ThemePackage) -> Vec<String> {
        validate_theme(theme)
            .into_iter()
            .map(|diagnostic| diagnostic.message)
            .collect()
    }

    /// The renderer asserts that every context has exactly the listed values.
    /// This test reaches each of them.
    #[test]
    fn lists_the_values_that_the_renderer_provides() {
        let markdown = "# 1\n## 2\n### 3\n#### 4\n##### 5\n###### 6\n\nText [a](https://example.com \"t\") ![i](i.png) **s** *e* `c`\n\n---\n\n```rs\ncode\n```\n\n> quote\n\n- item\n\n1. item\n\n| h |\n|---|\n| d |\n\n```mermaid\nA\n```\n\n```mermaid\nB\n```\n";
        let templates: BTreeMap<String, String> = TEMPLATE_VALUES
            .iter()
            .map(|(key, values)| {
                let insertions: String = values
                    .iter()
                    .map(|value| match *value {
                        "inner_html" => "{{{inner_html}}}".to_owned(),
                        value => format!("{{{{{value}}}}}"),
                    })
                    .collect();
                ((*key).to_owned(), format!("[{key}]{insertions}"))
            })
            .collect();
        let theme = ThemePackage {
            templates,
            ..theme(&[])
        };
        assert_eq!(validate_theme(&theme), []);

        let response = transform(TransformRequest {
            markdown: format!("---\nhinagata:\n  diagrams: image\n---\n\n{markdown}"),
            themes: vec![theme],
            default_theme_id: None,
            options: TransformOptions::default(),
            diagram_images: vec![DiagramImage {
                index: 1,
                source: "B".to_owned(),
                src: "b.png".to_owned(),
                alt: None,
                width: None,
                height: None,
            }],
        })
        .expect("Markdown should transform");

        assert_eq!(response.diagnostics, []);
        for (key, _) in TEMPLATE_VALUES {
            assert!(
                response.html.contains(&format!("[{key}]")),
                "'{key}' should be rendered: {}",
                response.html
            );
        }
    }

    /// Editors complete the keys and show the values from the schema.
    #[test]
    fn schema_lists_the_same_keys_and_values() {
        let schema: serde_json::Value =
            serde_json::from_str(include_str!("../../../schemas/theme.schema.json"))
                .expect("valid schema");
        let keys = schema["properties"]["templates"]["properties"]
            .as_object()
            .expect("template keys");

        assert_eq!(keys.len(), TEMPLATE_VALUES.len());
        for (key, values) in TEMPLATE_VALUES {
            let expected = if values.is_empty() {
                "It has no values.".to_owned()
            } else {
                format!("Values: {}.", values.join(", "))
            };
            let description = keys[*key]["description"].as_str().expect("description");
            assert!(description.ends_with(&expected), "{key}: {description}");
        }
    }

    #[test]
    fn reports_every_error_of_every_template_with_its_position() {
        let theme = theme(&[
            ("h1", "{{titel}}\n{{{text}}} {{#if}} {{ }}"),
            ("img", "{{src}} {{inner_html}}"),
            ("p", "{{{inner_html}} {{texts}} {{text"),
        ]);

        assert_eq!(
            messages(&theme),
            [
                "Failed to render template 'h1': unknown template value 'titel'.",
                "Failed to render template 'h1': raw insertion is not allowed for 'text'.",
                "Failed to render template 'h1': unsupported template syntax '#if'.",
                "Failed to render template 'h1': empty template value name",
                "Failed to render template 'img': unknown template value 'inner_html'.",
                "Failed to render template 'p': unclosed raw interpolation",
                "Failed to render template 'p': unknown template value 'texts'.",
                "Failed to render template 'p': unclosed escaped interpolation",
            ]
        );
        let raw_insertion = &validate_theme(&theme)[1];
        assert_eq!(raw_insertion.code, TEMPLATE_RENDER_ERROR);
        assert_eq!(
            raw_insertion.range,
            Some(DiagnosticRange {
                start_line: 2,
                start_column: 1,
                end_line: 2,
                end_column: 11,
            })
        );
    }

    #[test]
    fn reports_errors_after_a_missing_closing_brace() {
        let theme = theme(&[
            ("em", r"{{text} \{{titel}} {{texts}}"),
            ("p", "{{text}\">{{titel}} {{{text}}}"),
            ("strong", "{{{inner_html}} {{titel}} {{{text}}}"),
        ]);

        assert_eq!(
            messages(&theme),
            [
                "Failed to render template 'em': invalid template value name 'text} \\{{titel'.",
                "Failed to render template 'em': unknown template value 'texts'.",
                "Failed to render template 'p': invalid template value name 'text}\">{{titel'.",
                "Failed to render template 'p': unknown template value 'titel'.",
                "Failed to render template 'p': raw insertion is not allowed for 'text'.",
                "Failed to render template 'strong': invalid template value name 'inner_html}} {{titel}} {{{text'.",
                "Failed to render template 'strong': unknown template value 'titel'.",
                "Failed to render template 'strong': raw insertion is not allowed for 'text'.",
            ]
        );
    }

    #[test]
    fn ignores_escaped_delimiters() {
        assert_eq!(
            validate_theme(&theme(&[("p", r"\{{titel}} \{{{raw}}} }}")])),
            []
        );
    }

    #[test]
    fn reports_unknown_keys_and_allows_missing_templates() {
        let theme = theme(&[("h7", "{{anything}}")]);

        assert_eq!(
            messages(&theme),
            ["Template key 'h7' is unknown, so its template is never used."]
        );
        assert_eq!(validate_theme(&theme)[0].code, UNKNOWN_TEMPLATE_KEY);
    }
}
