#![allow(
    clippy::expect_used,
    reason = "helpers outside #[test] functions may panic"
)]

use std::collections::BTreeMap;

use md_hinagata_core::{
    FullDocumentOptions, ThemePackage, TransformOptions, TransformRequest, TransformResponse,
    transform,
};

const CSS: &str = "p { color: red; }\n";

fn transform_document(markdown: &str, css: Option<&str>, full: bool) -> TransformResponse {
    transform(TransformRequest {
        markdown: markdown.to_owned(),
        themes: vec![ThemePackage {
            id: "default".to_owned(),
            name: "Default".to_owned(),
            version: "0.1.0".to_owned(),
            source: None,
            css: css.map(str::to_owned),
            templates: BTreeMap::from([
                ("h1".to_owned(), "<h1>{{{inner_html}}}</h1>".to_owned()),
                ("p".to_owned(), "<p>{{{inner_html}}}</p>".to_owned()),
            ]),
            manifest: None,
        }],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions {
            full_document: full.then(|| FullDocumentOptions {
                fallback_title: "article & notes".to_owned(),
            }),
            ..TransformOptions::default()
        },
        diagram_images: Vec::new(),
    })
    .expect("transform should succeed")
}

fn with_css_mode(css_mode: &str) -> String {
    format!("---\nhinagata:\n  cssMode: {css_mode}\n---\n\n# Title\n\nBody")
}

#[test]
fn builds_a_complete_page() {
    let response = transform_document("# Title\n\nBody", Some(CSS), true);

    assert_eq!(
        response.html,
        "\
<!DOCTYPE html>
<html>
<head>
<meta charset=\"utf-8\">
<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">
<title>Title</title>
<style>
p { color: red; }
</style>
</head>
<body>
<main class=\"mh-document\">
<h1>Title</h1>
<p>Body</p>
</main>
</body>
</html>
",
    );
    assert_eq!(response.css, None);
    assert!(response.diagnostics.is_empty());
}

#[test]
fn applies_each_css_mode() {
    let page = |css_mode: &str| transform_document(&with_css_mode(css_mode), Some(CSS), true).html;

    // One file has to contain the CSS, so `separate` embeds it too.
    assert_eq!(page("separate"), page("style-tag"));
    assert_eq!(page("style-tag").matches("<style>").count(), 1);

    let inline = page("inline");
    assert!(!inline.contains("<style>"));
    assert!(
        inline.contains("<p style=\"color: red;\">Body</p>"),
        "{inline}"
    );

    let none = page("none");
    assert!(!none.contains("color"));
    assert!(none.contains("<main class=\"mh-document\">"));
}

#[test]
fn keeps_the_page_structure_without_css_or_content() {
    for css in [None, Some("\n")] {
        let page = transform_document("", css, true).html;
        assert!(!page.contains("<style>"));
        assert!(page.contains("<body>\n<main class=\"mh-document\"></main>\n</body>"));
    }
}

#[test]
fn takes_the_title_from_the_first_heading() {
    for (markdown, title) in [
        ("Intro\n\n## Second *level*\n\n# First", "Second level"),
        ("# A `<b>` & \"c\"", "A &lt;b&gt; &amp; &quot;c&quot;"),
        ("# </title><script>x</script>", "x"),
        ("日本語\n二行目\n===", "日本語 二行目"),
        // Quoted headings do not name the page.
        ("> # Quoted\n\nBody", "article &amp; notes"),
        ("#\n\nBody", "article &amp; notes"),
        ("Body", "article &amp; notes"),
    ] {
        let page = transform_document(markdown, None, true).html;
        assert!(
            page.contains(&format!("\n<title>{title}</title>\n")),
            "{markdown:?}: {page}"
        );
        assert!(!page.contains("<script>"), "{page}");
    }
}

#[test]
fn css_cannot_close_the_style_element() {
    let page = transform_document("Body", Some("</style><script>x</script>"), true).html;
    let head = page
        .split("</head>")
        .next()
        .expect("page should have a head");
    assert_eq!(head.matches("</style>").count(), 1);
    assert!(head.trim_end().ends_with("</style>"));
}

#[test]
fn fragments_are_unchanged() {
    let response = transform_document("# Title\n\nBody", Some(CSS), false);
    assert!(response.html.starts_with("<style>\n"));
    assert!(!response.html.contains("<html>"));
    assert_eq!(response.css.as_deref(), Some(CSS));
}
