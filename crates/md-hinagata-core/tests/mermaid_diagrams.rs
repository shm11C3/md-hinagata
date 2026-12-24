#![allow(
    clippy::expect_used,
    reason = "helpers outside #[test] functions may panic"
)]

use md_hinagata_core::{
    DiagramImage, DiagramMode, DiagramSource, INVALID_DIAGRAM_IMAGE, MISSING_TEMPLATE,
    TEMPLATE_RENDER_ERROR, ThemePackage, ThemeSource, TransformOptions, TransformRequest,
    TransformResponse, UNSUPPORTED_DIAGRAM_MODE, transform,
};

const CODEBLOCK_TEMPLATE: &str =
    "<pre class=\"mh-codeblock\"><code class=\"language-{{lang}}\">{{code}}</code></pre>";
const MERMAID_TEMPLATE: &str = "<pre class=\"mermaid\">{{code}}</pre>";
const MERMAID_IMAGE_TEMPLATE: &str = "<figure><img src=\"{{src}}\" alt=\"{{alt}}\" width=\"{{width}}\" height=\"{{height}}\" /></figure>";
const DIAGRAM: &str = "graph TD\n  A[\"<Start>\"] --> B";

/// Frontmatter that opts a document into diagram images.
const IMAGE_MODE: &str = "---\nhinagata:\n  diagrams: image\n---\n";

fn mermaid_markdown(source: &str) -> String {
    format!("```mermaid\n{source}\n```\n")
}

fn run(
    markdown: String,
    templates: &[(&str, &str)],
    diagram_images: Vec<DiagramImage>,
) -> TransformResponse {
    transform(TransformRequest {
        markdown: format!("{IMAGE_MODE}{markdown}"),
        themes: vec![theme_package(templates)],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images,
    })
    .expect("transform should succeed")
}

fn image(index: usize, source: &str, src: &str) -> DiagramImage {
    DiagramImage {
        index,
        source: source.to_owned(),
        src: src.to_owned(),
        alt: None,
        width: Some(640),
        height: Some(320),
    }
}

#[test]
fn mermaid_without_mermaid_template_renders_as_codeblock_without_warnings() {
    let with_mermaid = run(
        mermaid_markdown(DIAGRAM),
        &[("codeblock", CODEBLOCK_TEMPLATE)],
        Vec::new(),
    );

    assert_eq!(
        with_mermaid.html,
        "<pre class=\"mh-codeblock\"><code class=\"language-mermaid\">graph TD\n  A[&quot;&lt;Start&gt;&quot;] --&gt; B</code></pre>",
    );
    assert!(with_mermaid.diagnostics.is_empty());
}

#[test]
fn mermaid_without_any_template_reports_the_codeblock_template_as_before() {
    let response = run(
        mermaid_markdown(DIAGRAM),
        &[("p", "<p>{{text}}</p>")],
        Vec::new(),
    );

    assert_eq!(
        response.html,
        "<pre><code class=\"language-mermaid\">graph TD\n  A[&quot;&lt;Start&gt;&quot;] --&gt; B</code></pre>",
    );
    assert_eq!(response.diagnostics.len(), 1);
    assert_eq!(response.diagnostics[0].code, MISSING_TEMPLATE);
    assert_eq!(
        response.diagnostics[0].message,
        "Template 'codeblock' is missing."
    );
}

#[test]
fn mermaid_renders_through_mermaid_template_with_escaped_code() {
    let response = run(
        mermaid_markdown(DIAGRAM),
        &[
            ("codeblock", CODEBLOCK_TEMPLATE),
            ("mermaid", MERMAID_TEMPLATE),
        ],
        Vec::new(),
    );

    assert_eq!(
        response.html,
        "<pre class=\"mermaid\">graph TD\n  A[&quot;&lt;Start&gt;&quot;] --&gt; B</pre>",
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn mermaid_template_render_error_falls_back_to_builtin_codeblock_html() {
    let response = run(
        mermaid_markdown("graph TD"),
        &[("mermaid", "<pre class=\"mermaid\">{{lang}}</pre>")],
        Vec::new(),
    );

    assert_eq!(
        response.html,
        "<pre><code class=\"language-mermaid\">graph TD</code></pre>"
    );
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
}

#[test]
fn reports_diagram_sources_in_document_order_including_nested_blocks() {
    let markdown = [
        "```mermaid",
        "graph A",
        "```",
        "",
        "```ts",
        "const notADiagram = true;",
        "```",
        "",
        "> ```mermaid",
        "> graph B",
        "> ```",
        "",
        "- item",
        "",
        "  ```mermaid",
        "  graph C",
        "  ```",
    ]
    .join("\n");

    let response = run(markdown, &[], Vec::new());

    assert_eq!(
        response.diagrams,
        vec![
            DiagramSource {
                index: 0,
                source: "graph A".to_owned(),
            },
            DiagramSource {
                index: 1,
                source: "graph B".to_owned(),
            },
            DiagramSource {
                index: 2,
                source: "graph C".to_owned(),
            },
        ],
    );
}

#[test]
fn only_the_exact_mermaid_language_token_is_a_diagram() {
    let markdown = "```Mermaid\ngraph A\n```\n\n```mermaid title=\"x\"\ngraph B\n```\n".to_owned();

    let response = run(markdown, &[], Vec::new());

    assert_eq!(
        response.diagrams,
        vec![DiagramSource {
            index: 0,
            source: "graph B".to_owned(),
        }],
    );
}

#[test]
fn matching_diagram_image_renders_through_mermaid_image_template() {
    let response = run(
        mermaid_markdown(DIAGRAM),
        &[
            ("mermaid", MERMAID_TEMPLATE),
            ("mermaid_image", MERMAID_IMAGE_TEMPLATE),
        ],
        vec![image(0, DIAGRAM, "article.assets/mermaid-1a2b.png?v=1&x=2")],
    );

    assert_eq!(
        response.html,
        "<figure><img src=\"article.assets/mermaid-1a2b.png?v=1&amp;x=2\" alt=\"Diagram\" width=\"640\" height=\"320\" /></figure>",
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn matching_diagram_image_without_mermaid_image_template_uses_builtin_img_without_warnings() {
    let mut diagram_image = image(0, DIAGRAM, "https://example.com/a.png");
    diagram_image.alt = Some("Architecture \"overview\"".to_owned());
    diagram_image.height = None;

    let response = run(
        mermaid_markdown(DIAGRAM),
        &[("codeblock", CODEBLOCK_TEMPLATE)],
        vec![diagram_image],
    );

    assert_eq!(
        response.html,
        "<img src=\"https://example.com/a.png\" alt=\"Architecture &quot;overview&quot;\" width=\"640\" />",
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn diagram_image_is_used_without_any_theme() {
    let response = transform(TransformRequest {
        markdown: format!("{IMAGE_MODE}{}", mermaid_markdown("graph TD")),
        themes: Vec::new(),
        default_theme_id: None,
        options: TransformOptions::default(),
        diagram_images: vec![image(0, "graph TD", "a.png")],
    })
    .expect("transform should succeed");

    assert_eq!(
        response.html,
        "<img src=\"a.png\" alt=\"Diagram\" width=\"640\" height=\"320\" />"
    );
}

#[test]
fn nested_diagram_images_survive_container_fallbacks() {
    let markdown = [
        "> ```mermaid",
        "> graph A",
        "> ```",
        "",
        "3. step",
        "",
        "   ```mermaid",
        "   graph B",
        "   ```",
        "",
        "- note",
    ]
    .join("\n");
    let images = vec![image(0, "graph A", "a.png"), image(1, "graph B", "b.png")];

    // No theme: every container uses its built-in fallback.
    let without_theme = transform(TransformRequest {
        markdown: format!("{IMAGE_MODE}{markdown}"),
        themes: Vec::new(),
        default_theme_id: None,
        options: TransformOptions::default(),
        diagram_images: images.clone(),
    })
    .expect("transform should succeed");

    assert_eq!(
        without_theme.html,
        [
            "<blockquote>",
            "<img src=\"a.png\" alt=\"Diagram\" width=\"640\" height=\"320\" />",
            "</blockquote>",
            "<ol start=\"3\">",
            "<li>",
            "<p>step</p>",
            "<img src=\"b.png\" alt=\"Diagram\" width=\"640\" height=\"320\" />",
            "</li>",
            "</ol>",
            "<ul>",
            "<li>note</li>",
            "</ul>",
        ]
        .join("\n"),
    );

    // A theme without container templates: only the missing-template
    // warnings change, the images still appear.
    let with_theme = run(markdown, &[("p", "<p>{{{inner_html}}}</p>")], images);

    assert!(with_theme.html.contains("<img src=\"a.png\""));
    assert!(with_theme.html.contains("<img src=\"b.png\""));
    assert!(!with_theme.html.contains("language-mermaid"));
}

#[test]
fn stale_or_unmatched_diagram_images_keep_source_output() {
    let markdown = format!(
        "{}\n{}",
        mermaid_markdown("graph A"),
        mermaid_markdown("graph B")
    );

    let response = run(
        markdown,
        &[
            ("mermaid", MERMAID_TEMPLATE),
            ("mermaid_image", MERMAID_IMAGE_TEMPLATE),
        ],
        vec![
            // Index 0 was rendered from an older source.
            image(0, "graph OLD", "old.png"),
            // Index 1 matches.
            image(1, "graph B", "b.png"),
            // No block has index 2.
            image(2, "graph C", "c.png"),
        ],
    );

    assert_eq!(
        response.html,
        [
            "<pre class=\"mermaid\">graph A</pre>",
            "<figure><img src=\"b.png\" alt=\"Diagram\" width=\"640\" height=\"320\" /></figure>",
        ]
        .join("\n"),
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn unsafe_diagram_image_src_is_rejected_with_a_warning() {
    for src in [
        "javascript:alert(1)",
        " JaVaScRiPt:alert(1)",
        "",
        "data:text/html,x",
    ] {
        let response = run(
            mermaid_markdown("graph TD"),
            &[
                ("mermaid", MERMAID_TEMPLATE),
                ("mermaid_image", MERMAID_IMAGE_TEMPLATE),
            ],
            vec![image(0, "graph TD", src)],
        );

        assert_eq!(
            response.html, "<pre class=\"mermaid\">graph TD</pre>",
            "src {src:?}"
        );
        assert_eq!(response.diagnostics.len(), 1, "src {src:?}");
        assert_eq!(response.diagnostics[0].code, INVALID_DIAGRAM_IMAGE);
        assert!(!response.diagnostics[0].message.contains("graph"));
    }
}

#[test]
fn diagram_fields_use_camel_case_json_and_are_omitted_when_empty() {
    let request: TransformRequest = serde_json::from_value(serde_json::json!({
        "markdown": format!("{IMAGE_MODE}{}", mermaid_markdown("graph TD")),
        "diagramImages": [
            { "index": 0, "source": "graph TD", "src": "a.png", "width": 10 }
        ],
    }))
    .expect("request should deserialize");
    assert_eq!(request.diagram_images[0].width, Some(10));
    assert_eq!(request.diagram_images[0].alt, None);

    let response = transform(request).expect("transform should succeed");
    let serialized = serde_json::to_value(&response).expect("response should serialize");
    assert_eq!(
        serialized["diagrams"],
        serde_json::json!([{ "index": 0, "source": "graph TD" }]),
    );

    let without_diagrams = run("# Title".to_owned(), &[], Vec::new());
    let serialized = serde_json::to_value(&without_diagrams).expect("response should serialize");
    assert!(serialized.get("diagrams").is_none());
}

#[test]
fn source_mode_is_the_default_and_ignores_diagram_images() {
    for frontmatter in ["", "---\nhinagata:\n  diagrams: source\n---\n"] {
        let response = transform(TransformRequest {
            markdown: format!("{frontmatter}{}", mermaid_markdown("graph TD")),
            themes: vec![theme_package(&[
                ("mermaid", MERMAID_TEMPLATE),
                ("mermaid_image", MERMAID_IMAGE_TEMPLATE),
            ])],
            default_theme_id: Some("default".to_owned()),
            options: TransformOptions::default(),
            diagram_images: vec![image(0, "graph TD", "a.png")],
        })
        .expect("transform should succeed");

        assert_eq!(response.resolved_diagram_mode, DiagramMode::Source);
        assert_eq!(response.html, "<pre class=\"mermaid\">graph TD</pre>");
        assert!(response.diagrams.is_empty());
        assert!(response.diagnostics.is_empty());
    }
}

#[test]
fn image_mode_is_reported_as_resolved() {
    let response = run(mermaid_markdown("graph TD"), &[], Vec::new());

    assert_eq!(response.resolved_diagram_mode, DiagramMode::Image);
    assert_eq!(
        response
            .frontmatter
            .as_ref()
            .and_then(|frontmatter| frontmatter.diagrams.as_deref()),
        Some("image"),
    );
}

#[test]
fn unsupported_diagram_mode_falls_back_to_source_with_a_warning() {
    let response = transform(TransformRequest {
        markdown: format!(
            "---\nhinagata:\n  diagrams: svg\n---\n{}",
            mermaid_markdown("graph TD")
        ),
        themes: vec![theme_package(&[("mermaid", MERMAID_TEMPLATE)])],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: vec![image(0, "graph TD", "a.png")],
    })
    .expect("transform should succeed");

    assert_eq!(response.resolved_diagram_mode, DiagramMode::Source);
    assert_eq!(response.html, "<pre class=\"mermaid\">graph TD</pre>");
    assert!(response.diagrams.is_empty());
    assert_eq!(response.diagnostics.len(), 1);
    assert_eq!(response.diagnostics[0].code, UNSUPPORTED_DIAGRAM_MODE);
    assert_eq!(
        response.diagnostics[0].message,
        "Unsupported hinagata.diagrams 'svg'; falling back to 'source'.",
    );
}

fn theme_package(templates: &[(&str, &str)]) -> ThemePackage {
    ThemePackage {
        id: "default".to_owned(),
        name: "Default".to_owned(),
        version: "0.1.0".to_owned(),
        source: Some(ThemeSource::Bundled),
        css: None,
        templates: templates
            .iter()
            .map(|(key, template)| ((*key).to_owned(), (*template).to_owned()))
            .collect(),
        manifest: None,
    }
}
