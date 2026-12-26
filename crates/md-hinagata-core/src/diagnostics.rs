use serde::{Deserialize, Serialize};

pub const UNKNOWN_THEME: &str = "unknown-theme";
pub const INVALID_FRONTMATTER: &str = "invalid-frontmatter";
pub const UNSUPPORTED_CSS_MODE: &str = "unsupported-css-mode";
pub const UNSUPPORTED_LINE_BREAK_MODE: &str = "unsupported-line-break-mode";
pub const UNSUPPORTED_INLINE_CSS: &str = "unsupported-inline-css";
pub const MISSING_TEMPLATE: &str = "missing-template";
pub const UNKNOWN_TEMPLATE_KEY: &str = "unknown-template-key";
pub const TEMPLATE_RENDER_ERROR: &str = "template-render-error";
pub const INVALID_DIAGRAM_IMAGE: &str = "invalid-diagram-image";
pub const UNSUPPORTED_DIAGRAM_MODE: &str = "unsupported-diagram-mode";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticSeverity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiagnosticSource {
    Frontmatter,
    Theme,
    Template,
    Markdown,
    Renderer,
}

/// A position range in the file that the diagnostic is about. Lines and columns
/// are one-based, columns count UTF-16 code units, and the end is exclusive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticRange {
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub severity: DiagnosticSeverity,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<DiagnosticSource>,
    /// Path relative to the theme directory, as written in `theme.json`. Set for
    /// template errors when the theme package has a manifest.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<DiagnosticRange>,
}

impl Diagnostic {
    pub fn new(
        severity: DiagnosticSeverity,
        code: impl Into<String>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            severity,
            code: code.into(),
            message: message.into(),
            source: None,
            file: None,
            range: None,
        }
    }

    pub fn warning(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(DiagnosticSeverity::Warning, code, message)
    }

    pub fn error(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(DiagnosticSeverity::Error, code, message)
    }

    pub fn with_source(mut self, source: DiagnosticSource) -> Self {
        self.source = Some(source);
        self
    }

    pub fn with_file(mut self, file: Option<String>) -> Self {
        self.file = file;
        self
    }

    pub fn with_range(mut self, range: DiagnosticRange) -> Self {
        self.range = Some(range);
        self
    }
}
