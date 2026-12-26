# md-hinagata Testing Policy

> Target: `0.x.x` development  
> Related documents: `docs/requirements.ja.md`, `docs/design.ja.md`

This document defines how tests are placed and added in md-hinagata.

## 1. Principles

- Test against the acceptance criteria in the relevant GitHub issue and `docs/requirements.ja.md`.
- Add focused tests for behavior you change.
- Prove that a regression test works: undo the fix, see the test fail, then restore the fix. A test that also passes without the fix does not protect it.
- Colocate unit tests with the implementation they exercise.
- Keep integration tests, snapshot tests, and fixture-driven tests in dedicated `tests/` or `examples/` locations.
- Keep tests aligned with the responsibility boundary between the VS Code extension and the Rust core.

## 2. Placement Rules

### 2.1 Rust

Rust unit tests belong in the target module using `#[cfg(test)] mod tests`.

```txt
crates/md-hinagata-core/src/
  transform.rs
    -> transform unit tests
  frontmatter.rs
    -> frontmatter unit tests
```

Rust integration tests and snapshot tests belong under the crate-level `tests/` directory.

```txt
crates/md-hinagata-core/tests/
  core_snapshots.rs
```

Snapshot input and expected output fixtures belong under `examples/`.

```txt
examples/basic/sample.md
examples/basic/expected.html
examples/basic/.md-hinagata/themes/basic/
```

Treat `examples/basic` as a functional fixture, not only sample content. Keep `sample.md`, `expected.html`, and the basic theme files aligned when transform behavior changes.

Upstream conformance fixtures belong under `crates/md-hinagata-core/tests/fixtures/`. See the CommonMark conformance harness in section 3.3.

### 2.2 TypeScript / VS Code Extension

TypeScript unit tests belong near the source area they exercise.

```txt
apps/vscode-extension/src/commands/
  selectThemeCommand.ts
  commands.test.ts

apps/vscode-extension/src/services/
  documentStateService.ts
  services.test.ts
```

Unit tests for package-root files such as `package.json` belong near those files at the package root.

```txt
apps/vscode-extension/package.json
apps/vscode-extension/package.test.ts
```

If future tests need to launch the VS Code host, keep those separate from colocated unit tests and choose a dedicated integration-test location.

## 3. Test Targets

### 3.1 Rust Core

- Frontmatter parsing.
- Theme manifest parsing.
- Markdown transforms.
- Paragraph line break modes, including explicit hard-break preservation.
- Fallback behavior.
- Diagnostics.
- Template render errors.
- CommonMark parser conformance for MVP block elements (see 3.3).

### 3.2 VS Code Extension

- Command registration.
- Frontmatter updates.
- Theme resolution.
- Workspace theme resolution.
- Copy Generated HTML behavior, including theme CSS in generated HTML when the resolved theme has CSS.
- Webview HTML safety boundaries.
- Preview rendering the same generated HTML that Copy Generated HTML uses.

### 3.3 CommonMark Conformance

A curated subset of CommonMark 0.31.2 spec examples is checked in at
`crates/md-hinagata-core/tests/fixtures/commonmark/mvp-block-elements.json`
and exercised by `crates/md-hinagata-core/tests/commonmark_conformance.rs`.

Use this harness when:

- Changing the Rust parser path (`markdown.rs`, `transform.rs`, `renderer.rs`).
- Upgrading `comrak`.
- Adjusting fallback HTML behavior for block elements (`h1`-`h6`, `hr`, `p`, codeblock, blockquote, `ul`, `ol`, `li`).

The harness runs each example through `transform` with no theme so the renderer uses its built-in HTML, then normalizes two intentional differences before comparing to the spec:

- md-hinagata strips the trailing newline inside code blocks.
- md-hinagata adds an `id` slug attribute to headings.

Examples that intentionally diverge from the spec (a leading `---` that opens frontmatter, raw HTML escaping by default) are listed in the `KNOWN_DIFFERENT` constant in `commonmark_conformance.rs` with a searchable reason. Adding to that list is a deliberate decision: prefer fixing the underlying parser behavior when the difference is unintentional.

Refresh the fixture from the upstream CommonMark spec with:

```bash
node scripts/refresh-commonmark-fixture.mjs
```

The script pins the CommonMark version. Bumping it is a separate, deliberate change and may require updating `KNOWN_DIFFERENT` if upstream example numbering shifts.

Use the official CommonMark spec examples for parser-level conformance, the local `examples/basic` fixture for transform-level (theme-rendered) snapshots, and the GitHub Flavored Markdown spec only when GFM coverage is explicitly in scope (out of scope for the `0.1.0` MVP).

### 3.4 Manual QA

Before the `0.1.0` release, verify:

- Editing Markdown updates the Preview.
- Saving `h2.hinagata` updates the Preview.
- Saving `styles.css` updates the Preview.
- Changing `hinagata.theme` in frontmatter switches the theme.
- Unknown themes produce a warning.
- Copy Generated HTML copies `examples/basic/expected.html`, including theme CSS.
- Preview renders the same generated HTML as the copy command.

For `0.2.0` CSS output modes, verify each `hinagata.cssMode` value with Preview and Copy Generated HTML:

- `style-tag`: Preview renders generated HTML with theme CSS from the embedded `<style>` tag; Copy Generated HTML copies the same `<style>` tag output.
- `inline`: Preview renders generated HTML with inline `style` attributes; Copy Generated HTML copies the same inline HTML.
- `separate`: Preview and Copy Generated HTML both use `TransformResponse.html` without Preview-only CSS injection.
- `none`: Preview and Copy Generated HTML both use generated document HTML without theme CSS.
- Invalid `hinagata.cssMode`: Theme Manager shows the requested value and resolved fallback, and diagnostics show the warning.

For `hinagata.lineBreakMode`, verify paragraph output without adding CSS
`white-space` rules:

- `markdown`: ordinary paragraph line endings remain HTML source newlines and
  explicit Markdown hard breaks remain `<br />`.
- `br`: ordinary and explicit paragraph line endings are emitted as `<br />`;
  a one-line paragraph does not gain an empty first line.
- `wbr`: ordinary paragraph line endings are emitted as `<wbr />` without
  whitespace, while explicit hard breaks remain `<br />`.
- Invalid value: Theme Manager shows the requested value and `markdown`
  fallback, and diagnostics show `unsupported-line-break-mode`.
- Tight list items and other non-paragraph internal line endings are unchanged.

Preview and Copy Generated HTML must consume the same transformed HTML for all
three modes. Do not validate the feature through CSS `white-space: pre-line`,
because template or formatter newlines are not document content.

For `hinagata.diagrams: image`, the E2E suite covers rendering, PNG and SVG
files, reuse, cleanup, and scripts in Generated HTML. Verify by hand:

- Preview shows each diagram as an image, and editing a diagram updates it.
- A diagram with a syntax error keeps its source, and diagnostics show
  `mermaid-render-failed` with the line.
- In an untrusted workspace, diagrams stay source and no files are written.

When a VS Code launch configuration for the basic example is present, use it for preview QA. The example workspace should make `.md-hinagata/themes/basic` available as a workspace theme, and opening the preview for `sample.md` should show generated content rather than the placeholder.

## 4. Commands

Run from the repository root:

```bash
pnpm run check
pnpm run lint
pnpm run test
```

To test only the Rust workspace:

```bash
cargo test --workspace
```

To test only the VS Code extension:

```bash
pnpm --filter md-hinagata-vscode-extension run test
```

To run the VS Code Extension Host E2E smoke test:

```bash
pnpm run test:e2e
```

This builds the WASM bridge, builds the extension bundle, copies
`examples/basic` into a temporary workspace, launches VS Code against that
workspace, opens `sample.md`, verifies the contributed commands, and runs the
Preview, Copy HTML, and Create Theme from Default commands without packaging a
VSIX.

To run the packaged VSIX smoke test used for release QA:

```bash
pnpm run test:e2e:packaged
```

This builds the WASM bridge, builds a release extension bundle, packages the
extension with `vsce package --no-dependencies`, installs the generated VSIX
into a clean VS Code test environment, and runs the same E2E suite against the
installed extension. Run this before release preparation PRs and whenever
package contributions, activation events, VSIX contents, or active Markdown
command targeting changes.

To collect local test coverage:

```bash
pnpm run test:coverage
```

Rust coverage uses `cargo llvm-cov --workspace --summary-only`, so it requires
`cargo-llvm-cov` to be installed locally. Vitest coverage uses the V8 coverage
provider for the VS Code extension source files under `src/**/*.ts`; benchmark
files are excluded from coverage totals.

Pull requests from branches in this repository also run the `Coverage` workflow.
The workflow posts sticky PR comments for Rust coverage and Vitest coverage.

## 5. Benchmarks

Use benchmarks when changing refresh, theme resolution, transform, or packaging
performance. Benchmarks are not part of the default CI test set because results
depend on the local machine.

Run the VS Code extension benchmarks from the repository root:

```bash
pnpm run bench
```

The extension benchmark suite includes:

- theme resolution and active Markdown refresh paths.
- large Markdown transform through the WASM bridge when
  `apps/vscode-extension/wasm/md_hinagata_wasm.js` is present.
- large Markdown scaling for 100, 400, and 1000 generated sections.
- `hinagata.cssMode: inline` transform cost for 400 and 1000 generated sections.
- Preview Webview HTML regeneration for a visible preview panel.

The large Markdown and Preview fixtures are generated in memory. The 400-section
Markdown fixture is about 160 KB and the 400-section generated HTML fixture is
about 220 KB. Run `pnpm run build:wasm` before `pnpm run bench` when the WASM
benchmark is needed and the local `wasm/` artifact is missing.

The VS Code Extension Host E2E smoke test also records one real VS Code Preview
update measurement for a generated 400-section Markdown document. Because
the Preview runs no scripts for this document, this E2E timing measures command
execution through Webview HTML assignment and Preview tab visibility, not a
Chromium paint-complete callback from inside the Webview.

For before/after comparisons, save a baseline before the change and compare
after the change. Adjust the output path for your OS; for example, use `/tmp`
on macOS/Linux or `%TEMP%` on Windows.

```bash
pnpm --filter ./apps/vscode-extension run bench -- --outputJson /tmp/md-hinagata-bench-before.json
pnpm --filter ./apps/vscode-extension run bench -- --compare /tmp/md-hinagata-bench-before.json
```

Record the benchmark command and notable before/after results in the PR when a
change is justified by performance.
