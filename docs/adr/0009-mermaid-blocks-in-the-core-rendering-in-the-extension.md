# Mermaid blocks belong to the transform core, diagram rendering to the extension

Proposed, awaiting maintainer approval: this ADR records options and a
recommendation. It does not decide product scope, architecture boundaries,
security defaults, or template contracts. Those choices stay open until the
maintainer approves them, and the open questions below must be settled
before implementation starts.

Recommendation: the Rust transform core recognizes fenced code blocks whose
language token is `mermaid` as their own block and renders them through a
new optional theme template key, `mermaid`, without rendering the diagram
itself (option A). Diagram rendering to an image is a later, separate VS Code
extension feature that feeds rendered image references back into the same
transform, so Preview and Copy Generated HTML keep sharing one
`TransformResponse.html` (option B). An external renderer such as
`@mermaid-js/mermaid-cli` is not bundled or invoked (option C).

## Context

A Markdown document with a ```` ```mermaid ```` fence currently produces an
ordinary code block. The renderer treats it like any other `CodeBlock`,
renders it through the `codeblock` template with `lang: "mermaid"`, and the
Generated HTML shows the diagram source as escaped text.

A real conversion showed the gap. A WordPress article written in Markdown
contained an architecture diagram as a `mermaid` fence and needed it as a
static image:

- WordPress rejects SVG uploads by default, and its HTML filtering often
  strips inline `<svg>` from post content, so neither SVG file nor inline SVG
  was a reliable target.
- A PNG referenced by `<img>` was the only output that survived the CMS.
- The diagram had to be rendered by hand outside md-hinagata with
  `mermaid-cli`, which drives a headless Chrome, at 2x scale, then uploaded
  to the WordPress media library by hand, and the uploaded URL pasted into
  the `src` of an `<img>` in the Generated HTML.

Rendering a mermaid diagram needs a browser DOM and layout engine: mermaid.js
measures text and lays out SVG in a live document. The Rust/WASM transform
core (`crates/md-hinagata-core`, `crates/md-hinagata-wasm`) is a pure
transform with no DOM, no VS Code API, and no file system access, so it
cannot render diagrams. We are not aware of a Rust implementation of mermaid
layout that matches mermaid.js output, and writing one is outside the product
purpose.

Existing decisions and defaults that constrain the options:

- ADR 0002 and ADR 0003: output that is part of the Generated HTML contract
  belongs to the transform core, and Preview and Copy Generated HTML consume
  the same `TransformResponse.html`. Copy-only or Preview-only
  post-processing was rejected for CSS modes and syntax highlighting.
- ADR 0004 and ADR 0005: new element structure is exposed through optional
  theme template keys, and raw HTML insertion is limited to explicitly
  allowlisted values such as `inner_html`.
- The Preview webview is created with `enableScripts: false` and
  `localResourceRoots: []`. Its CSP is `default-src 'none'`, allows images
  only from the webview resource origin, and allows scripts only with a
  nonce.
- Raw HTML in Markdown is off by default, workspace themes load only in
  trusted workspaces, and CMS posting, site generation, and general document
  conversion are non-goals.

## Considered Options

### Option A: core-only block recognition and a `mermaid` template key

The Markdown parser keeps the fence as a distinct block when the first
info-string token is `mermaid`, matching the language-token rule in ADR 0003.
The renderer renders it through a new optional template key, `mermaid`, with
context `{ code }`, where `code` is the diagram source for escaped insertion
with `{{code}}`. A theme for a site that loads mermaid.js can emit:

```hbs
<pre class="mermaid">{{code}}</pre>
```

mermaid.js on the target site reads the element's text content, so escaped
source is the correct input. md-hinagata renders no diagram.

- Responsibility boundary: unchanged. Block recognition and template
  rendering are already core responsibilities, and the core stays free of DOM
  and file system access.
- Security defaults: unchanged. No raw template value is added, and the
  Preview webview keeps `enableScripts: false`. Any script execution happens
  on the target site, under that site's policy.
- Bundle size and dependencies: none added. comrak already exposes the info
  string.
- CMS that only accepts `<img>`: does not help. Preview shows the source as
  text, and WordPress without a mermaid plugin still needs a hand-rendered
  image. It does help sites that already load mermaid.js, and it is the
  structural prerequisite for option B.

### Option B: option A plus diagram rendering in the VS Code extension

The extension owns a browser engine through webviews, so mermaid.js can
render diagrams to SVG there. Two ways to place the rendering were
considered:

- Render inside the existing Preview webview. This needs `enableScripts: true`
  in the webview that also displays Generated HTML from workspace themes,
  which weakens the current default. It also makes the diagram a
  Preview-only effect unless Copy Generated HTML post-processes the HTML,
  which is the pattern ADR 0002 rejected.
- Render in a dedicated, script-enabled renderer webview that receives only
  diagram source and a bundled mermaid.js, and never displays Generated HTML.
  The extension host collects the result, writes an image file, and passes a
  reference into the `TransformRequest` (for example keyed by a hash of the
  diagram source). The core then renders the `mermaid` template with an
  extended context such as `{ code, src, alt, width, height }`, so a theme can
  emit `<img>` and Preview and Copy see the same HTML.

The second placement is the one this ADR recommends for any rendering
follow-up.

Outputs considered for Copy and export:

- Inline SVG in Generated HTML. This needs a new Raw Template Value with a
  sanitization boundary like `highlighted_html` in ADR 0003. mermaid SVG
  contains `<style>` elements and, with HTML labels, `<foreignObject>`
  content, so the allowlist would be broad. WordPress commonly strips inline
  SVG anyway.
- An SVG or PNG file written next to the document and referenced by `<img>`.
  PNG survives a CMS that only accepts `<img>`. Producing PNG in a webview
  means drawing the SVG to a canvas, and SVG with `<foreignObject>` HTML
  labels can taint the canvas, so PNG export likely needs mermaid's HTML
  labels turned off, which changes text layout.
- A `data:` URI inside `<img src>`. This avoids file writes, but data URIs
  enlarge the HTML and may be removed by CMS HTML filtering such as
  WordPress kses for users without `unfiltered_html`.

Effects:

- Responsibility boundary: preserved if the extension renders and writes
  files and the core only consumes image references through the template
  context. The core gains no DOM or file system dependency. The extension
  gains a new kind of file write next to the user's document.
- Security defaults: the renderer webview runs scripts, so mermaid
  `securityLevel` must be pinned to `strict` (HTML tags in labels encoded,
  click interactions disabled) and must not be overridable by documents
  through mermaid init directives. The renderer webview's CSP allows only the
  nonce-tagged bundled script and no network access. The Preview webview
  keeps `enableScripts: false`. Inline SVG output, if ever allowed, needs its
  own sanitizer and allowlist decision. Writing files from a workspace
  document probably needs to be disabled in untrusted workspaces.
- Bundle size and dependencies: mermaid.js adds several megabytes to the
  extension package and brings its own dependency tree. Loading it lazily,
  only in the renderer webview, keeps activation cost unchanged. Rendered
  output depends on the mermaid version and available fonts, so the same
  source can produce different images across extension releases.
- CMS that only accepts `<img>`: PNG plus `<img>` matches what WordPress
  accepts. md-hinagata still does not upload images because CMS posting is a
  non-goal, so the author still uploads the file and either edits `src` or
  relies on a configured URL prefix. The manual mermaid-cli step goes away;
  the upload step remains.

### Option C: external renderer (`@mermaid-js/mermaid-cli`)

The extension or a future CLI shells out to mermaid-cli, which uses puppeteer
and a Chromium build.

- Responsibility boundary: moves rendering into an external process that
  neither the extension nor the core controls. A future CLI would depend on a
  browser install.
- Security defaults: running an external command configured per workspace is
  arbitrary command execution, which conflicts with the Workspace Trust model.
  puppeteer also downloads a browser binary at install time.
- Bundle size and dependencies: Chromium is far too large to ship in the
  extension package, and requiring a system Chrome makes the feature depend
  on the user's environment.
- CMS that only accepts `<img>`: produces good PNG output, which is the
  current manual workflow, but no better than option B for the upload step.

A hosted renderer such as a public mermaid rendering service was not
considered further, because sending document content to a third party
conflicts with the local-only processing model.

## Proposed Decision

- Adopt option A in the transform core first. It is small, keeps every
  current boundary and default, and fixes the structure question (a
  `mermaid` block with its own template key) that any rendering feature
  builds on.
- Treat option B as a separate follow-up in the VS Code extension, with
  rendering in a dedicated renderer webview and image references passed into
  the transform, not with Preview-only rendering or Copy-only
  post-processing. It needs its own ADR or design update once the open
  questions are settled.
- Reject option C for the extension. Authors who need mermaid-cli output can
  keep rendering images themselves and reference them from Markdown.

## Consequences

If the proposal is approved:

- A new optional template key, `mermaid`, becomes public theme surface with
  the context `{ code }`. Option B would later extend that context with image
  fields, which is additive.
- Documents without `mermaid` fences produce identical output.
- The bundled `default` theme gains a `mermaid` template or deliberately
  relies on the fallback, depending on the fallback decision below.
- The current `render_template` path emits `missing-template` whenever a
  theme lacks a key, so option A needs either a fallback to the `codeblock`
  template that does not warn or an accepted new warning for existing themes.
- The core stays free of mermaid.js, DOM, and file system dependencies, and
  the WASM bundle size does not change for option A.
- Option B, if approved later, changes extension security posture (a
  script-enabled renderer webview, file writes next to documents) and adds a
  large dependency, so it must be reviewed against the security requirements
  separately.

## Open Questions

- Missing-template fallback: when a theme has no `mermaid` template, should
  the block render through the theme's `codeblock` template with
  `lang: "mermaid"` and no warning, preserving today's output for every
  existing theme, or use a built-in fallback such as
  `<pre class="mermaid">…</pre>` with a `missing-template` warning? This
  proposal leans toward the `codeblock` fallback so existing themes do not
  change output or gain warnings.
- Template context: is `{ code }` enough, or should the context also carry
  `lang` and `raw` for symmetry with `codeblock`?
- Opt-in or default: should `mermaid` block recognition always apply, or only
  when a theme defines the `mermaid` template or the document opts in through
  frontmatter? With the `codeblock` fallback, recognition by default is
  invisible to existing themes.
- Rendering opt-in (option B): should diagram rendering run by default for
  every `mermaid` fence, or only when the document or a setting opts in, for
  example `hinagata.diagrams: image`?
- Output format default (option B): PNG for CMS compatibility, SVG for
  quality and size, or both? If PNG, at what scale, and is turning off
  mermaid HTML labels acceptable?
- Image file location (option B): next to the Markdown document, in a sibling
  directory such as `{document}.assets/`, or under `.md-hinagata/`? How are
  files named (content hash) and are stale files cleaned up?
- Image `src` (option B): relative path, or a configurable public URL prefix
  so the author only uploads files without editing the HTML?
- Inline SVG: should inline SVG ever be an allowed output, given that it
  needs a new Raw Template Value and a sanitizer allowlist?
- Untrusted workspaces (option B): is diagram rendering, or only the file
  write, disabled in untrusted workspaces?
