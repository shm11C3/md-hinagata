# Mermaid blocks belong to the transform core, diagram rendering to the extension

Accepted: md-hinagata supports mermaid diagrams in two layers that ship as
one feature. The Rust transform core recognizes fenced code blocks whose
language token is `mermaid` and renders them through two new optional theme
template keys, `mermaid` and `mermaid_image`. For documents that opt in with
`hinagata.diagrams: image`, the VS Code extension renders the diagrams with a
bundled mermaid.js in the Preview webview, writes them as image files next to
the document, and feeds the image references back into the same transform.
Preview and Copy Generated HTML keep sharing one `TransformResponse.html`.
An external renderer such as `@mermaid-js/mermaid-cli` is not bundled or
invoked.

The maintainer approved the new public surface (the `mermaid` and
`mermaid_image` template keys and the `hinagata.diagrams` frontmatter key),
the Preview security change (one bundled, nonce-tagged mermaid.js script with
`securityLevel: "strict"`), and workspace file writes limited to documents
that opt in. The remaining choices below were delegated as implementation
details and are recorded with their rationale.

## Context

A Markdown document with a ```` ```mermaid ```` fence currently produces an
ordinary code block. The renderer treats it like any other `CodeBlock`,
renders it through the `codeblock` template with `lang: "mermaid"`, and both
Preview and the Generated HTML show the diagram source as escaped text.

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
- The author could not see the diagram in the md-hinagata Preview while
  writing.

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
  allowlisted values such as `inner_html`. Template Interpolation has no
  conditionals, so one template cannot switch between two output shapes.
- The Preview webview is created with `enableScripts: false` and
  `localResourceRoots: []`. Its CSP is `default-src 'none'`, allows images
  only from the webview resource origin, and allows scripts only with a
  nonce. The design document already allows `img-src` to be widened when
  needed. The Preview replaces `webview.html` on every update.
- VS Code has no hidden or headless webview. A webview runs only inside a
  visible panel or view, so any in-editor rendering has to happen in a
  webview the user can see.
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
- CMS that only accepts `<img>`: does not help on its own. Preview still
  shows the source as text, and WordPress without a mermaid plugin still
  needs a hand-rendered image. It helps sites that already load mermaid.js,
  and it is the structural base for option B.

### Option B: option A plus rendering, display, and image export in the extension

The extension owns a browser engine through webviews, so a bundled mermaid.js
can render diagrams there. Option B covers three user-facing capabilities:

- Display in VS Code: the Preview shows each diagram as an image instead of
  its source.
- Image export: rendered diagrams are written as PNG or SVG files, and the
  Generated HTML references them with `<img>`, so Copy Generated HTML produces
  HTML that a CMS accepting only `<img>` can use after the files are
  uploaded.
- An explicit command, for example `md-hinagata: Export Diagram Images`,
  that renders and writes every diagram in the active document without
  copying HTML.

#### Where rendering runs

- A dedicated, hidden renderer webview. Rejected because VS Code has no
  hidden webview; a separate visible panel only for rendering would be poor
  UX.
- The Preview webview, with scripts enabled only for one nonce-tagged,
  bundled renderer script. Chosen. The CSP keeps `script-src` limited to
  that nonce, so any script-like content in Generated HTML still cannot run,
  and raw HTML stays off. The renderer script receives diagram source through
  `postMessage`, not by reading the displayed HTML. It renders off-screen
  with `mermaid.render`, then posts the SVG (and, for PNG, the encoded image
  bytes) back to the extension host. The script and mermaid.js load from the
  extension media directory, which becomes the only `localResourceRoots`
  entry needed for scripts.
- Mermaid in the extension host (Node.js) with a DOM shim such as jsdom.
  Rejected because mermaid needs real text measurement and layout, which DOM
  shims do not provide.

#### Keeping Preview and Copy on one Generated HTML

1. The extension transforms the document. A `mermaid` block without a
   rendered image renders through the `mermaid` template (option A output).
   The `TransformResponse` gains a `diagrams` list with one entry per
   recognized `mermaid` block in document order: `{ index, source }`, where
   `index` is the block's zero-based position among `mermaid` blocks and
   `source` is the unescaped fence content exactly as the core parsed it.
   The core is the only place that decides what a `mermaid` block is. The
   extension neither parses the Markdown itself nor reads sources back from
   theme-rendered HTML, which a theme may omit or change.
2. For each `diagrams` entry, the extension computes a cache key from the
   `source`, the renderer settings (format, scale, mermaid configuration),
   and the bundled mermaid version. The key is private to the extension; the
   core never computes or compares it. Entries whose key has no cached image
   go to the Preview renderer script.
3. The extension host writes the returned image to the document's
   `{document}.assets/` directory, named by that key, so an unchanged diagram
   is never rendered or written twice.
4. The extension transforms again with a new `TransformRequest` field,
   `diagramImages`, a list of `{ index, source, src, alt, width, height }`. The
   core matches each entry to the `mermaid` block with the same `index` and
   uses the image only when `source` equals that block's source. A missing
   entry or a source mismatch, for example after the document changed
   between the two transforms, keeps the `mermaid` template output for that
   block. Matched blocks render through the `mermaid_image` template with
   context `{ code, src, alt, width, height }`.
5. Preview and Copy Generated HTML both use that second
   `TransformResponse.html`. The Preview resolves the relative `src` through
   a `<base href>` that points at the document directory as a webview URI,
   with `localResourceRoots` widened to the image directory only. Copy keeps
   the same relative `src`, so the copied HTML is byte-for-byte what Preview
   shows.

A second template key is needed because Template Interpolation has no
conditionals. A theme that lacks `mermaid_image` falls back to a built-in
`<img src="…" alt="…" width="…" height="…">`. A theme that wants a wrapper,
for example `<figure>`, defines the key.

When Copy Generated HTML runs while Preview is closed, no renderer is
available. The copied HTML then uses cached images where they exist and the
`mermaid` template for the rest, with an info diagnostic that names how many
diagrams were not rendered. The export command opens the Preview, or asks
the user to, before it renders.

#### Output formats

- PNG file. This is the format that survives a CMS that only accepts `<img>`.
  The renderer draws the SVG to a canvas at a fixed scale (2x by default,
  matching the manual workflow). SVG with `<foreignObject>` HTML labels can
  taint the canvas, so PNG rendering turns off mermaid HTML labels, which
  changes text wrapping compared with mermaid's default output. Canvas
  conversion needs `blob:` or `data:` in the Preview `img-src`.
- SVG file. Smaller and sharp at any size, and useful for sites that accept
  SVG, but WordPress rejects SVG uploads by default.
- Inline SVG in Generated HTML. Rejected. It needs a new Raw Template
  Value with a sanitization boundary like `highlighted_html` in ADR 0003.
  mermaid SVG contains `<style>` elements and possibly `<foreignObject>`
  content, so the allowlist would be broad, and WordPress commonly strips
  inline SVG anyway.
- A `data:` URI inside `<img src>`. Rejected. It avoids file
  writes, but enlarges the HTML and may be removed by CMS HTML filtering such
  as WordPress kses for users without `unfiltered_html`.

#### Effects

- Responsibility boundary: preserved. The extension renders, writes files,
  and passes image references through the `TransformRequest`. The core only
  chooses a template from those references and gains no DOM or file system
  dependency. The `TransformResponse` gains `diagrams`, the
  `TransformRequest` gains `diagramImages`, and the theme schema gains
  `mermaid` and `mermaid_image`.
- Security defaults: the Preview webview changes from `enableScripts: false`
  to scripts allowed only by nonce. mermaid `securityLevel` is pinned to
  `strict` (HTML tags in labels encoded, click interactions disabled), and
  documents cannot override it through mermaid init directives or frontmatter
  config. The renderer script has no network access under the CSP.
  `localResourceRoots` grows by the extension media directory and the image
  directory. Writing files next to a document is new behavior and is
  disabled in untrusted workspaces, where `mermaid` blocks keep the option A
  output.
- Failure handling: a diagram that fails to parse or render keeps the option
  A output for that block and produces a warning diagnostic, for example
  `mermaid-render-failed` with `source: "extension"`. Diagnostics include a
  short reason but never the diagram source.
- Bundle size and dependencies: mermaid.js adds several megabytes to the
  extension package and brings its own dependency tree. It loads only into
  the Preview webview, so extension activation cost is unchanged. Rendered
  output depends on the mermaid version and the fonts available to the
  webview, so the same source can produce different images across extension
  releases or machines. Including the mermaid version in the cache hash
  forces re-rendering after an upgrade.
- CMS that only accepts `<img>`: PNG plus `<img>` matches what WordPress
  accepts, and the manual mermaid-cli step goes away. md-hinagata still does
  not upload images because CMS posting is a non-goal, so the author uploads
  the files and edits `src`, or uploads them to a path that matches the
  relative `src`.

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
  current manual workflow, but is no better than option B for the upload step
  and gives no in-editor display.

A hosted renderer such as a public mermaid rendering service was not
considered further, because sending document content to a third party
conflicts with the local-only processing model.

## Decision

- Options A and B ship together as the mermaid feature, in two pull
  requests: first the core (the `mermaid` block, the `mermaid` and
  `mermaid_image` template keys, the `diagrams` response list, the
  `diagramImages` request list, and `hinagata.diagrams` parsing), then the
  extension (renderer, Preview display, image writing, and the export
  command). Option C is rejected; authors who prefer mermaid-cli output can
  keep rendering images themselves and reference them from Markdown.
- Opt-in per document: `hinagata.diagrams` accepts `source` and `image`, and
  defaults to `source`, which is today's output. `image` turns on rendering,
  Preview display, and export. An unsupported value falls back to `source`
  with a warning, like `hinagata.lineBreakMode`. Rationale: rendering writes
  files into the workspace, so only documents that ask for it may do so.
- Where images go: opt-in documents write images straight into a sibling
  `{document}.assets/` directory, not into extension storage first, with
  content-hash file names derived from the extension cache key. Each export
  removes images in that directory that no current diagram references.
  Rationale: Preview and Copy then use the same relative `src`, which keeps
  ADR 0002 intact; content hashes make unchanged diagrams free and make
  stale files easy to identify.
- Preview runs exactly one bundled, nonce-tagged script that loads mermaid.js
  with `securityLevel: "strict"`; documents cannot override it. Scripts
  embedded in Generated HTML must still never run, and tests must guarantee
  this. File writes are disabled in untrusted workspaces. Rationale: VS Code
  has no hidden webview, so the Preview is the only in-editor place with a
  browser engine; the nonce keeps the change limited to one known script.
- `mermaid` missing-template fallback: a theme without `mermaid` renders the
  block through its `codeblock` template with `lang: "mermaid"`, with no
  warning. Rationale: existing themes produce the same output as today.
- `mermaid_image` missing-template fallback: a built-in
  `<img src="…" alt="…" width="…" height="…" />`, with no warning; attributes
  without a value are omitted. Rationale: an image is the only sensible
  output once a diagram is rendered, and existing themes should not gain
  warnings.
- Template contexts: `mermaid` gets `{ code }`. `mermaid_image` gets
  `{ code, src, alt, width, height }`. The extension takes `alt` from the
  diagram's mermaid `accTitle` when it renders it and passes it in
  `diagramImages`; the core falls back to the fixed default `Diagram`.
  Rationale: `accTitle` is the author's own accessible title, and the core
  stays free of mermaid syntax.
- Output format: PNG by default at 2x scale, with SVG as an option. PNG
  rendering turns off mermaid HTML labels. Rationale: PNG is what a CMS that
  only accepts `<img>` takes, 2x matches the manual workflow, and HTML labels
  would taint the canvas.
- Copy while the Preview is closed: diagrams without a current image fall
  back to source output, and the transform reports an info diagnostic with
  the number of unrendered diagrams. Rationale: Copy must not block on a
  renderer the user has not opened.
- Mermaid theme: fixed to mermaid's `default` theme for the first release.
  Rationale: theme selection adds public configuration that no current use
  needs.
- Inline SVG is not an allowed output. Rationale: it would need a new Raw
  Template Value and a broad sanitizer allowlist, and WordPress commonly
  strips it.

## Consequences

- Two optional template keys, `mermaid` with `{ code }` and `mermaid_image`
  with `{ code, src, alt, width, height }`, and the frontmatter key
  `hinagata.diagrams` become public surface.
- Documents without `mermaid` fences, and documents that do not opt in,
  produce identical output.
- The bundled `default` theme relies on the fallbacks until a theme design
  for diagrams is chosen.
- The Preview webview runs one bundled script. Security tests must cover
  that scripts embedded in Generated HTML still do not run and that mermaid
  security settings cannot be overridden by a document.
- The extension writes files into the user's workspace for the first time,
  only for opt-in documents in trusted workspaces. Naming and stale-image
  cleanup must be tested.
- The extension package grows by the size of mermaid.js. Release notes should
  call that out.
- The core stays free of mermaid.js, DOM, and file system dependencies, and
  the WASM bundle size does not change.

## Future Work

- A per-document public URL prefix for image `src`, as a new frontmatter key,
  so authors only upload files without editing the HTML. Deferred; not part
  of the first release.
- Mermaid theme selection from the theme manifest.
