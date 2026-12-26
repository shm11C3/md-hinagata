#![allow(
    clippy::expect_used,
    reason = "helpers outside #[test] functions may panic"
)]

use std::{collections::BTreeMap, fs, path::PathBuf};

use md_hinagata_core::{
    CssOutputMode, INVALID_FRONTMATTER, LineBreakMode, MISSING_TEMPLATE, TEMPLATE_RENDER_ERROR,
    ThemeManifest, ThemePackage, ThemeSource, TransformOptions, TransformRequest, UNKNOWN_THEME,
    transform,
};

#[test]
fn transforms_basic_example_to_expected_html() {
    let article = read_repo_file("examples/basic/sample.md");
    let expected_html = read_repo_file("examples/basic/expected.html");
    let expected_css = read_repo_file("examples/basic/.md-hinagata/themes/basic/styles.css");
    let request = TransformRequest {
        markdown: article,
        themes: vec![basic_example_theme()],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.resolved_theme_id, "basic");
    assert_eq!(response.resolved_css_mode, CssOutputMode::StyleTag);
    assert_eq!(response.resolved_line_break_mode, LineBreakMode::Markdown);
    assert_eq!(
        response
            .frontmatter
            .as_ref()
            .and_then(|frontmatter| frontmatter.theme.as_deref()),
        Some("basic"),
    );
    assert_eq!(
        response
            .frontmatter
            .as_ref()
            .and_then(|frontmatter| frontmatter.output.as_deref()),
        Some("fragment"),
    );
    assert_eq!(response.html, expected_html.trim_end());
    assert_eq!(response.css.as_deref(), Some(expected_css.as_str()));
    assert!(response.diagnostics.is_empty());
}

#[test]
fn transforms_additional_example_samples_without_diagnostics() {
    for (markdown_path, theme_id, expected_marker) in [
        (
            "examples/basic/knowledge-base.md",
            "docs-clean",
            "docs-heading--h1",
        ),
        (
            "examples/basic/product-update.md",
            "release-note",
            "release-heading--h1",
        ),
        (
            "examples/basic/editorial-article.md",
            "editorial",
            "editorial-title",
        ),
    ] {
        let response = transform(TransformRequest {
            markdown: read_repo_file(markdown_path),
            themes: vec![example_workspace_theme(theme_id)],
            default_theme_id: Some(theme_id.to_owned()),
            options: TransformOptions::default(),
            diagram_images: Vec::new(),
        })
        .expect("transform should succeed");

        assert_eq!(response.resolved_theme_id, theme_id);
        assert_eq!(response.resolved_css_mode, CssOutputMode::StyleTag);
        assert_eq!(
            response
                .frontmatter
                .as_ref()
                .and_then(|frontmatter| frontmatter.theme.as_deref()),
            Some(theme_id),
        );
        assert!(
            response.html.contains(expected_marker),
            "{markdown_path} should render theme-specific HTML",
        );
        assert!(
            response.html.contains("<main class=\"mh-document\">"),
            "{markdown_path} should include the document wrapper",
        );
        assert!(
            response.css.as_deref().is_some_and(|css| !css.is_empty()),
            "{theme_id} should include theme CSS",
        );
        assert!(
            response.diagnostics.is_empty(),
            "{markdown_path} diagnostics: {:?}",
            response.diagnostics,
        );
    }
}

#[test]
fn reports_unknown_theme_and_falls_back_to_default_theme() {
    let request = TransformRequest {
        markdown: [
            "---",
            "hinagata:",
            "  theme: missing",
            "  output: fragment",
            "---",
            "",
            "# Title",
        ]
        .join("\n"),
        themes: vec![theme_package(
            "default",
            [("h1", "<h1 id=\"{{id}}\">{{{inner_html}}}</h1>")],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.resolved_theme_id, "default");
    assert_eq!(response.html, "<h1 id=\"title\">Title</h1>");
    assert_eq!(response.diagnostics[0].code, UNKNOWN_THEME);
}

#[test]
fn reports_missing_template_and_uses_builtin_fallback() {
    let request = TransformRequest {
        markdown: "Body text.".to_owned(),
        themes: vec![theme_package("default", [])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<p>Body text.</p>");
    assert_eq!(response.diagnostics[0].code, MISSING_TEMPLATE);
}

#[test]
fn renders_deep_headings_and_thematic_breaks_with_theme_templates() {
    let request = TransformRequest {
        markdown: "#### Four *em*\n\n##### Five\n\n###### Six\n\n---\n\n> ***\n".to_owned(),
        themes: vec![theme_package(
            "default",
            [
                (
                    "h4",
                    "<h4 id=\"{{id}}\" class=\"l{{level}}\">{{{inner_html}}}</h4>",
                ),
                ("h5", "<h5>{{text}}</h5>"),
                ("h6", "<p class=\"h6\">{{text}}</p>"),
                ("hr", "<div class=\"rule\"></div>"),
                ("blockquote", "<blockquote>{{{inner_html}}}</blockquote>"),
            ],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(
        response.html,
        [
            "<h4 id=\"four-em\" class=\"l4\">Four <em>em</em></h4>",
            "<h5>Five</h5>",
            "<p class=\"h6\">Six</p>",
            "<div class=\"rule\"></div>",
            "<blockquote><div class=\"rule\"></div></blockquote>",
        ]
        .join("\n"),
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn missing_deep_heading_and_thematic_break_templates_use_builtin_html_without_warnings() {
    let request = TransformRequest {
        markdown: "#### Four\n\n##### Five\n\n###### Six\n\n---\n".to_owned(),
        themes: vec![theme_package("default", [])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(
        response.html,
        [
            "<h4 id=\"four\">Four</h4>",
            "<h5 id=\"five\">Five</h5>",
            "<h6 id=\"six\">Six</h6>",
            "<hr />",
        ]
        .join("\n"),
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn renders_table_with_theme_templates() {
    let request = TransformRequest {
        markdown: "| A | B |\n| :-- | --: |\n| `x` | 2 |\n".to_owned(),
        themes: vec![theme_package(
            "default",
            [
                ("table", "<table class=\"t\">{{{inner_html}}}</table>"),
                ("tr", "<tr>{{{inner_html}}}</tr>"),
                ("th", "<th data-align=\"{{align}}\">{{{inner_html}}}</th>"),
                ("td", "<td data-align=\"{{align}}\">{{{inner_html}}}</td>"),
            ],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(
        response.html,
        [
            "<table class=\"t\"><thead>",
            "<tr><th data-align=\"left\">A</th>",
            "<th data-align=\"right\">B</th></tr>",
            "</thead>",
            "<tbody>",
            "<tr><td data-align=\"left\"><code>x</code></td>",
            "<td data-align=\"right\">2</td></tr>",
            "</tbody></table>",
        ]
        .join("\n"),
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn table_sections_are_fixed_wrappers_not_theme_templates() {
    let request = TransformRequest {
        markdown: "| A |\n| --- |\n| 1 |\n".to_owned(),
        themes: vec![theme_package(
            "default",
            [
                ("table", "<table>{{{inner_html}}}</table>"),
                ("thead", "<x-head>{{{inner_html}}}</x-head>"),
                ("tbody", "<x-body>{{{inner_html}}}</x-body>"),
                ("tr", "<tr>{{{inner_html}}}</tr>"),
                ("th", "<th>{{{inner_html}}}</th>"),
                ("td", "<td>{{{inner_html}}}</td>"),
            ],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(
        response.html,
        "<table><thead>\n<tr><th>A</th></tr>\n</thead>\n<tbody>\n<tr><td>1</td></tr>\n</tbody></table>",
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn renders_table_without_theme_using_builtin_fallback() {
    let request = TransformRequest {
        markdown: "| A | B |\n| --- | :-: |\n| 1 | 2 |\n".to_owned(),
        themes: Vec::new(),
        default_theme_id: None,
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert!(response.html.contains("<table>"));
    assert!(response.html.contains("<th align=\"center\">B</th>"));
    assert!(response.html.contains("<td>1</td>"));
    assert!(!response.html.contains("| --- |"));
}

#[test]
fn table_without_table_template_reports_only_the_table_template() {
    let request = TransformRequest {
        markdown: "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n".to_owned(),
        themes: vec![theme_package("legacy", [("p", "<p>{{{inner_html}}}</p>")])],
        default_theme_id: Some("legacy".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert!(response.html.contains("<td>4</td>"));
    assert_eq!(response.diagnostics.len(), 1);
    assert_eq!(response.diagnostics[0].code, MISSING_TEMPLATE);
    assert!(response.diagnostics[0].message.contains("'table'"));
}

#[test]
fn reports_template_render_error_for_unknown_value_and_uses_element_fallback() {
    let request = TransformRequest {
        markdown: "# Title".to_owned(),
        themes: vec![theme_package("default", [("h1", "<h1>{{titel}}</h1>")])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<h1 id=\"title\">Title</h1>");
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
    assert_eq!(
        response.diagnostics[0].message,
        "Failed to render template 'h1': unknown template value 'titel'.",
    );
    assert_eq!(
        serde_json::to_value(&response.diagnostics[0].range).expect("range should serialize"),
        serde_json::json!({
            "startLine": 1,
            "startColumn": 5,
            "endLine": 1,
            "endColumn": 14,
        }),
    );
}

#[test]
fn template_render_errors_name_the_template_file_of_the_manifest() {
    // Block and inline templates are rendered on separate paths.
    for (key, markdown) in [("h1", "# Title"), ("strong", "**Title**")] {
        let mut theme = theme_package("default", [(key, "{{titel}}")]);
        let file = format!("templates/{key}.hinagata");
        theme.manifest = Some(ThemeManifest {
            schema_version: None,
            id: theme.id.clone(),
            name: theme.name.clone(),
            version: theme.version.clone(),
            entry_css: Some("styles.css".to_owned()),
            templates: BTreeMap::from([(key.to_owned(), file.clone())]),
        });
        let request = TransformRequest {
            markdown: markdown.to_owned(),
            themes: vec![theme],
            default_theme_id: Some("default".to_owned()),
            options: TransformOptions::default(),
            diagram_images: Vec::new(),
        };

        let response = transform(request).expect("transform should succeed");

        let diagnostic = response
            .diagnostics
            .iter()
            .find(|diagnostic| diagnostic.code == TEMPLATE_RENDER_ERROR)
            .expect("the template should fail");
        assert_eq!(diagnostic.file, Some(file));
    }
}

#[test]
fn reports_template_render_error_for_disallowed_raw_value_and_uses_element_fallback() {
    let request = TransformRequest {
        markdown: "Body text.".to_owned(),
        themes: vec![theme_package("default", [("p", "<p>{{{ text }}}</p>")])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<p>Body text.</p>");
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
    assert_eq!(
        response.diagnostics[0].message,
        "Failed to render template 'p': raw insertion is not allowed for 'text'.",
    );
}

#[test]
fn renders_compat_raw_codeblock_value_as_escaped_insertion() {
    let request = TransformRequest {
        markdown: ["```", "<script>", "```"].join("\n"),
        themes: vec![theme_package(
            "default",
            [("codeblock", "<pre><code>{{raw}}</code></pre>")],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<pre><code>&lt;script&gt;</code></pre>");
    assert!(response.diagnostics.is_empty());
}

#[test]
fn renders_scalar_list_context_values() {
    let request = TransformRequest {
        markdown: "3. Third".to_owned(),
        themes: vec![theme_package(
            "default",
            [
                (
                    "ol",
                    "<ol data-start=\"{{start}}\" data-ordered=\"{{ordered}}\">{{{inner_html}}}</ol>",
                ),
                ("li", "<li>{{{inner_html}}}</li>"),
            ],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(
        response.html,
        "<ol data-start=\"3\" data-ordered=\"true\"><li>Third</li></ol>",
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn reports_template_render_error_for_raw_codeblock_value_and_uses_element_fallback() {
    let request = TransformRequest {
        markdown: ["```", "<script>", "```"].join("\n"),
        themes: vec![theme_package(
            "default",
            [("codeblock", "<pre><code>{{{raw}}}</code></pre>")],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<pre><code>&lt;script&gt;</code></pre>");
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
    assert_eq!(
        response.diagnostics[0].message,
        "Failed to render template 'codeblock': raw insertion is not allowed for 'raw'.",
    );
}

#[test]
fn reports_template_render_error_for_unclosed_interpolation() {
    let request = TransformRequest {
        markdown: "Body text.".to_owned(),
        themes: vec![theme_package("default", [("p", "<p>{{text</p>")])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<p>Body text.</p>");
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
    assert_eq!(
        response.diagnostics[0].message,
        "Failed to render template 'p': unclosed escaped interpolation",
    );
}

#[test]
fn reports_template_render_error_for_unsupported_template_construct() {
    let request = TransformRequest {
        markdown: "Body text.".to_owned(),
        themes: vec![theme_package(
            "default",
            [("p", "<p>{{#if text}}{{text}}{{/if}}</p>")],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<p>Body text.</p>");
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
    assert_eq!(
        response.diagnostics[0].message,
        "Failed to render template 'p': unsupported template syntax '#if text'.",
    );
}

#[test]
fn renders_literal_interpolation_delimiters() {
    let request = TransformRequest {
        markdown: "Body text.".to_owned(),
        themes: vec![theme_package("default", [("p", "<p>Use \\{{name}}</p>")])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.html, "<p>Use {{name}}</p>");
    assert!(response.diagnostics.is_empty());
}

#[test]
fn reports_invalid_frontmatter_without_silently_accepting_it() {
    let request = TransformRequest {
        markdown: ["---", "hinagata:", "  theme: [", "---", "", "# Title"].join("\n"),
        themes: vec![theme_package(
            "default",
            [("h1", "<h1 id=\"{{id}}\">{{{inner_html}}}</h1>")],
        )],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    };

    let response = transform(request).expect("transform should succeed");

    assert_eq!(response.resolved_theme_id, "default");
    assert_eq!(response.frontmatter, None);
    assert_eq!(response.html, "<h1 id=\"title\">Title</h1>");
    assert_eq!(response.diagnostics[0].code, INVALID_FRONTMATTER);
}

fn basic_example_theme() -> ThemePackage {
    ThemePackage {
        id: "basic".to_owned(),
        name: "Basic Example".to_owned(),
        version: "0.1.0".to_owned(),
        source: Some(ThemeSource::Workspace),
        css: Some(read_repo_file(
            "examples/basic/.md-hinagata/themes/basic/styles.css",
        )),
        templates: [
            ("h1", "templates/h1.hinagata"),
            ("h2", "templates/h2.hinagata"),
            ("h3", "templates/h3.hinagata"),
            ("p", "templates/p.hinagata"),
            ("codeblock", "templates/codeblock.hinagata"),
        ]
        .into_iter()
        .map(|(key, path)| {
            (
                key.to_owned(),
                read_repo_file(format!("examples/basic/.md-hinagata/themes/basic/{path}")),
            )
        })
        .collect(),
        manifest: None,
    }
}

fn example_workspace_theme(theme_id: &str) -> ThemePackage {
    let theme_root = format!("examples/basic/.md-hinagata/themes/{theme_id}");
    let manifest: ThemeManifest =
        serde_json::from_str(&read_repo_file(format!("{theme_root}/theme.json")))
            .expect("example theme manifest should be valid JSON");
    let templates = manifest
        .templates
        .iter()
        .map(|(key, path)| {
            (
                key.to_owned(),
                read_repo_file(format!("{theme_root}/{path}")),
            )
        })
        .collect();
    let css = manifest
        .entry_css
        .as_ref()
        .map(|path| read_repo_file(format!("{theme_root}/{path}")));

    ThemePackage {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        source: Some(ThemeSource::Workspace),
        css,
        templates,
        manifest: Some(manifest),
    }
}

fn theme_package<const N: usize>(id: &str, templates: [(&str, &str); N]) -> ThemePackage {
    ThemePackage {
        id: id.to_owned(),
        name: id.to_owned(),
        version: "0.1.0".to_owned(),
        source: Some(ThemeSource::Bundled),
        css: None,
        templates: templates
            .into_iter()
            .map(|(key, template)| (key.to_owned(), template.to_owned()))
            .collect::<BTreeMap<_, _>>(),
        manifest: None,
    }
}

fn read_repo_file(path: impl AsRef<str>) -> String {
    fs::read_to_string(repo_root().join(path.as_ref())).expect("fixture should be readable")
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|path| path.parent())
        .expect("crate should live under crates/md-hinagata-core")
        .to_path_buf()
}
