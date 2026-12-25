//! Behavior tests for the optional `a`, `img`, `strong`, `em`, and `code`
//! templates.
#![allow(
    clippy::expect_used,
    reason = "helpers outside #[test] functions may panic"
)]

use md_hinagata_core::{
    TEMPLATE_RENDER_ERROR, ThemePackage, ThemeSource, TransformOptions, TransformRequest,
    TransformResponse, transform,
};

const PARAGRAPH: (&str, &str) = ("p", "<p>{{{inner_html}}}</p>");

#[test]
fn theme_controls_link_and_image_structure() {
    let response = render(
        "[site](https://example.com/?a=1&b=2 \"T\") ![x & y](i.png \"cap\")",
        &[
            PARAGRAPH,
            (
                "a",
                "<a href=\"{{href}}\" title=\"{{title}}\" data-text=\"{{text}}\" target=\"_blank\" rel=\"noopener\">{{{inner_html}}}</a>\n",
            ),
            (
                "img",
                "<figure><img src=\"{{src}}\" alt=\"{{alt}}\" /><figcaption>{{title}}</figcaption></figure>\n",
            ),
        ],
    );

    assert_eq!(
        response.html,
        concat!(
            "<p><a href=\"https://example.com/?a=1&amp;b=2\" title=\"T\" data-text=\"site\" target=\"_blank\" rel=\"noopener\">site</a> ",
            "<figure><img src=\"i.png\" alt=\"x &amp; y\" /><figcaption>cap</figcaption></figure></p>",
        )
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn nested_inline_templates_compose() {
    let response = render(
        "**[a `b<c>`](u) *d***",
        &[
            PARAGRAPH,
            ("a", "<a class=\"l\" href=\"{{href}}\">{{{inner_html}}}</a>"),
            ("strong", "<b title=\"{{text}}\">{{{inner_html}}}</b>"),
            ("em", "<i>{{{inner_html}}}</i>"),
            ("code", "<kbd title=\"{{text}}\">{{{inner_html}}}</kbd>"),
        ],
    );

    assert_eq!(
        response.html,
        concat!(
            "<p><b title=\"a b&lt;c&gt; d\"><a class=\"l\" href=\"u\">a ",
            "<kbd title=\"b&lt;c&gt;\">b&lt;c&gt;</kbd></a> <i>d</i></b></p>",
        )
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn inline_templates_apply_in_every_block_with_inline_content() {
    let em = ("em", "<i>{{{inner_html}}}</i>");
    for (markdown, expected) in [
        ("# *x*", "<h1 id=\"x\"><i>x</i></h1>"),
        ("- *x*", "<ul>\n<li><i>x</i></li>\n</ul>"),
        ("> *x*", "<blockquote>\n<p><i>x</i></p>\n</blockquote>"),
        (
            "| *x* |\n|---|",
            "<table>\n<thead>\n<tr>\n<th><i>x</i></th>\n</tr>\n</thead>\n</table>",
        ),
    ] {
        assert_eq!(render(markdown, &[em]).html, expected);
    }
}

#[test]
fn missing_inline_templates_use_builtin_html_without_warnings() {
    let response = render("[a](u) ![b](i) **c** *d* `e`", &[PARAGRAPH]);

    assert_eq!(
        response.html,
        "<p><a href=\"u\">a</a> <img src=\"i\" alt=\"b\" /> <strong>c</strong> <em>d</em> <code>e</code></p>"
    );
    assert!(response.diagnostics.is_empty());
}

#[test]
fn template_file_newline_does_not_add_a_space_to_the_text() {
    for newline in ["\n", "\r\n"] {
        let template = format!("<i>{{{{{{inner_html}}}}}}</i>{newline}");
        let response = render("a*b*c", &[PARAGRAPH, ("em", template.as_str())]);
        assert_eq!(response.html, "<p>a<i>b</i>c</p>");

        // A line break that belongs to the content is kept.
        let bare = format!("{{{{{{inner_html}}}}}}{newline}");
        let response = render("[a\n](u)b", &[PARAGRAPH, ("a", bare.as_str())]);
        assert_eq!(response.html, "<p>a\nb</p>");
    }
}

#[test]
fn unsafe_urls_reach_templates_as_empty_values() {
    let response = render(
        "[x](javascript:alert) ![y](<java\tscript:alert>)",
        &[
            PARAGRAPH,
            ("a", "<a href=\"{{href}}\">{{{inner_html}}}</a>"),
            ("img", "<img src=\"{{src}}\" alt=\"{{alt}}\">"),
        ],
    );

    assert_eq!(
        response.html,
        "<p><a href=\"\">x</a> <img src=\"\" alt=\"y\"></p>"
    );
}

#[test]
fn inline_template_error_falls_back_for_that_element_only() {
    let response = render(
        "**a *b***",
        &[
            PARAGRAPH,
            ("strong", "<b>{{nope}}</b>"),
            ("em", "<i>{{{inner_html}}}</i>"),
        ],
    );

    assert_eq!(response.html, "<p><strong>a <i>b</i></strong></p>");
    assert_eq!(response.diagnostics.len(), 1);
    assert_eq!(response.diagnostics[0].code, TEMPLATE_RENDER_ERROR);
    assert_eq!(
        response.diagnostics[0].message,
        "Failed to render template 'strong': unknown template value 'nope'."
    );
}

fn render(markdown: &str, templates: &[(&str, &str)]) -> TransformResponse {
    let theme = ThemePackage {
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
    };
    transform(TransformRequest {
        markdown: markdown.to_owned(),
        themes: vec![theme],
        default_theme_id: Some("default".to_owned()),
        options: TransformOptions::default(),
        diagram_images: Vec::new(),
    })
    .expect("transform should succeed")
}
