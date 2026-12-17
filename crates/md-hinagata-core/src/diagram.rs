//! Diagram blocks that need rendering outside the transform core.
//!
//! The core recognizes `mermaid` fences but cannot render them: rendering
//! needs a browser DOM. The core reports each diagram's source in
//! [`TransformResponse::diagrams`](crate::TransformResponse), and a caller that
//! rendered them passes the images back through
//! [`TransformRequest::diagram_images`](crate::TransformRequest). See
//! `docs/adr/0009-mermaid-blocks-in-the-core-rendering-in-the-extension.md`.

use serde::{Deserialize, Serialize};

use crate::MarkdownBlock;

/// How diagram blocks appear in Generated HTML, set by `hinagata.diagrams`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiagramMode {
    /// Diagram source through the `mermaid` template (or `codeblock`). The
    /// core reports no diagrams and ignores supplied images.
    #[default]
    Source,
    /// Rendered images where the caller supplies them, source output
    /// elsewhere. The core reports diagram sources for the caller to render.
    Image,
}

/// A recognized diagram block, in document order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramSource {
    /// Zero-based position among the document's diagram blocks.
    pub index: usize,
    /// Unescaped fence content, exactly as the core parsed it.
    pub source: String,
}

/// A rendered image for one diagram block, supplied by the caller.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramImage {
    /// The [`DiagramSource::index`] of the block this image belongs to.
    pub index: usize,
    /// The source the image was rendered from. The image is used only when it
    /// equals the block's current source.
    pub source: String,
    /// Image URL inserted into the generated HTML.
    pub src: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

/// Alternative text used when a [`DiagramImage`] has no `alt`.
pub const DEFAULT_DIAGRAM_ALT: &str = "Diagram";

/// Collects diagram blocks in document order, including nested blocks.
pub fn collect_diagram_sources(blocks: &[MarkdownBlock]) -> Vec<DiagramSource> {
    let mut diagrams = Vec::new();
    collect_into(blocks, &mut diagrams);
    diagrams
}

fn collect_into(blocks: &[MarkdownBlock], diagrams: &mut Vec<DiagramSource>) {
    for block in blocks {
        match block {
            MarkdownBlock::Mermaid { index, code } => diagrams.push(DiagramSource {
                index: *index,
                source: code.clone(),
            }),
            MarkdownBlock::Blockquote { children, .. } => collect_into(children, diagrams),
            MarkdownBlock::List { items, .. } => {
                for item in items {
                    collect_into(&item.children, diagrams);
                }
            }
            _ => {}
        }
    }
}

/// Finds the image for diagram `index` whose source still matches `source`.
pub(crate) fn find_diagram_image<'a>(
    images: &'a [DiagramImage],
    index: usize,
    source: &str,
) -> Option<&'a DiagramImage> {
    images
        .iter()
        .find(|image| image.index == index && image.source == source)
}
