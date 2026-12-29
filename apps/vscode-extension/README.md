# md-hinagata

md-hinagata is a VS Code extension for turning Markdown into theme-controlled HTML fragments.

It is for writers and teams who want to keep authoring in Markdown while controlling the final HTML structure with theme templates. A Markdown document selects its theme through frontmatter, md-hinagata renders the themed preview in VS Code, and the generated HTML can be copied for use in a CMS, design system, internal wiki, knowledge base, or other publishing workflow.

## Demo

![md-hinagata demo](https://raw.githubusercontent.com/shm11C3/md-hinagata/main/assets/video/demo.gif)

## Features

- Edit Markdown with the standard VS Code editor.
- Select a document theme through `hinagata.theme` frontmatter.
- Complete `hinagata` frontmatter keys and supported values in Markdown files.
- Preview the generated themed HTML in a side panel.
- Copy the generated HTML fragment to the clipboard.
- Export the document as a complete HTML page.
- Render mermaid diagrams as image files.
- Inspect the current theme files from the md-hinagata sidebar.
- Use workspace themes from `.md-hinagata/themes/{themeId}`.
- Edit `.hinagata` template files with syntax highlighting.
- Refresh the preview when Markdown or active theme files are saved.

## Getting Started

Open a Markdown file and add md-hinagata frontmatter:

```md
---
hinagata:
  theme: default
  output: fragment
---

# Title

Body text.
```

Then run one of the md-hinagata commands from the Command Palette.

In Markdown frontmatter, VS Code completion suggests the `hinagata` block,
supported child keys, fixed `output` / `cssMode` / `lineBreakMode` / `diagrams` values, and
selectable theme IDs.

## Examples

Open the repository's [`examples/basic`](https://github.com/shm11C3/md-hinagata/tree/main/examples/basic) folder as a VS Code workspace, trust the workspace, then open one of these Markdown files and run `md-hinagata: Open Preview`.

| Sample                                                                                                         | Theme          | What it shows                                                             |
| -------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------- |
| [`sample.md`](https://github.com/shm11C3/md-hinagata/blob/main/examples/basic/sample.md)                       | `basic`        | Minimal fixture used by automated HTML snapshot tests.                    |
| [`knowledge-base.md`](https://github.com/shm11C3/md-hinagata/blob/main/examples/basic/knowledge-base.md)       | `docs-clean`   | Runbook-style knowledge base content with steps, lists, quotes, and code. |
| [`product-update.md`](https://github.com/shm11C3/md-hinagata/blob/main/examples/basic/product-update.md)       | `release-note` | Release note formatting for highlights, fixes, and migration notes.       |
| [`editorial-article.md`](https://github.com/shm11C3/md-hinagata/blob/main/examples/basic/editorial-article.md) | `editorial`    | Article-style output with long-form typography.                           |

The sample workspace themes are under [`examples/basic/.md-hinagata/themes`](https://github.com/shm11C3/md-hinagata/tree/main/examples/basic/.md-hinagata/themes).

## CSS Output Mode

Set `hinagata.cssMode` in document frontmatter to choose how theme CSS is represented. The document frontmatter is the source of truth; the extension does not add separate copy commands for each mode.

| Mode        | What `Copy Generated HTML` copies and `Open Generated HTML` shows   |
| ----------- | ------------------------------------------------------------------- |
| `style-tag` | Generated HTML with a `<style>` tag. This is the default.           |
| `inline`    | Generated HTML with supported CSS expanded into `style` attributes. |
| `separate`  | Generated document HTML without an embedded `<style>` tag.          |
| `none`      | Generated document HTML without theme CSS.                          |

## Preview Background

By default, the area of Preview that the theme does not color has the editor
background. Set `md-hinagata.previewBackground` to a CSS color to change it, for
example to match the page you publish to:

```json
{
  "md-hinagata.previewBackground": "#ffffff"
}
```

A `body` background in the theme CSS takes precedence, but one on `html` or
`:root` is covered. The setting affects only Preview; copied and exported HTML
stay the same.

The setting does not change the text color. Without theme CSS in Preview, as
with `cssMode: separate` or `none`, text keeps the editor color, so choose a
background that contrasts with it.

## Paragraph Line Break Mode

Set `hinagata.lineBreakMode` to control ordinary Markdown line endings inside
paragraphs:

| Mode       | Generated paragraph HTML                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| `markdown` | Keeps ordinary line endings as HTML source newlines; explicit Markdown hard breaks become `<br />`. Default. |
| `br`       | Converts ordinary line endings to `<br />` too.                                                               |
| `wbr`      | Converts ordinary line endings to `<wbr />` without whitespace; explicit hard breaks remain `<br />`.        |

The transform does not use CSS `white-space` or Generated HTML formatting to
implement these modes, so Preview and copied HTML share the same stable output.

## Mermaid Diagram Images

Fenced code blocks with the `mermaid` language appear as source by default. Set
`hinagata.diagrams: image` to use images instead:

```yaml
hinagata:
  theme: default
  diagrams: image
```

- Open Preview to render the diagrams. Images are written to
  `article.assets/` next to `article.md` (`article.markdown.assets/` for
  `article.markdown`), and the generated HTML refers
  to them with a relative `<img src>`. Upload the images together with the HTML.
- Unchanged diagrams are not rendered again. If Preview is closed, copied HTML
  uses the images that already exist and keeps the source of the others.
- `md-hinagata: Export Diagram Images` creates all missing images and removes
  generated images that the document no longer uses. Other files in the
  directory are not touched.
- The mermaid `accTitle` of a diagram becomes the `alt` text.
- Images are PNG at 2x scale. Set `md-hinagata.diagramImageFormat` to `svg` if
  your site accepts SVG.
- Images are written only in trusted workspaces.

## Commands

| Command                                  | What it does                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| `md-hinagata: Open Preview`              | Opens the themed HTML preview beside the current Markdown editor.                           |
| `md-hinagata: Copy Generated HTML`       | Copies the generated HTML fragment for the current Markdown document.                       |
| `md-hinagata: Open Generated HTML`       | Shows the generated HTML in a read-only editor that follows your changes.                   |
| `md-hinagata: Export Diagram Images`     | Creates the diagram images of the current document and removes unused ones.                 |
| `md-hinagata: Export Full HTML`          | Saves the current Markdown document as a complete HTML page.                                |
| `md-hinagata: Select Theme`              | Updates the current Markdown document's `hinagata.theme` frontmatter.                       |
| `md-hinagata: Validate Current Theme`    | Checks the whole theme of the current Markdown document.                                    |
| `md-hinagata: Create Missing Template`   | Copies templates that a workspace theme lacks from the bundled default theme.               |
| `md-hinagata: Create Theme from Default` | Copies the bundled default theme into the current workspace and opens the new `theme.json`. |

### Missing Templates

`md-hinagata: Create Missing Template` lists the templates of the bundled
default theme that the current workspace theme does not have, such as `table` or
`h4` in an older theme. It copies the ones you choose and adds them to
`theme.json`.

- Existing files are never overwritten, and `theme.json` keeps its formatting.
- Only templates are copied. Add the CSS that the new HTML needs to your theme.
- Choose `table`, `tr`, `th`, and `td` together. The others are not used without
  `table`.

### Theme Validation

`md-hinagata: Validate Current Theme` also checks templates that the current
document does not use. It lists every problem in the Problems panel:

- template syntax errors, and values that the template cannot insert
- required fields that are missing in `theme.json`, and unknown template keys
- template and CSS files that are missing or outside the theme directory

Elements without a template are fine. They use the built-in HTML.

The command checks saved files, and only when you run it. When you save a theme
file, the results for that file and for `theme.json` disappear. Saving
`theme.json` removes all results. Run the command again to check the changes.

### Full HTML Export

`md-hinagata: Export Full HTML` asks where to save, then writes one HTML file
that opens in a browser. It works in trusted workspaces.

- The title is the first heading, or the file name when there is none.
- CSS follows `hinagata.cssMode`. The theme CSS goes into `<head>` for
  `style-tag` and also for `separate`, because the page is a single file.
- Diagrams are exported as source unless the document sets
  `hinagata.diagrams: image`, as in Preview and Copy.
- Diagram images and other relative links stay relative. Save the page next to
  the Markdown file to keep them working.
- The page has no `lang` attribute. Add one if you publish the file as is.

## Workspace Themes

Workspace themes live under `.md-hinagata/themes/{themeId}`:

Use `md-hinagata: Create Theme from Default` to create an editable workspace
theme with the expected file set. In trusted workspaces, the command also
updates the active Markdown document to use the new theme when a Markdown editor
is active.

```txt
.md-hinagata/
  themes/
    company-blog/
      theme.json
      styles.css
      templates/
        h1.hinagata
        h2.hinagata
        h3.hinagata
        p.hinagata
        codeblock.hinagata
        blockquote.hinagata
        ul.hinagata
        ol.hinagata
        li.hinagata
```

A theme manifest looks like this:

```json
{
  "schemaVersion": "0.1",
  "id": "company-blog",
  "name": "Company Blog",
  "version": "1.0.0",
  "entryCss": "styles.css",
  "templates": {
    "h1": "templates/h1.hinagata",
    "h2": "templates/h2.hinagata",
    "h3": "templates/h3.hinagata",
    "p": "templates/p.hinagata",
    "codeblock": "templates/codeblock.hinagata",
    "blockquote": "templates/blockquote.hinagata",
    "ul": "templates/ul.hinagata",
    "ol": "templates/ol.hinagata",
    "li": "templates/li.hinagata"
  }
}
```

`entryCss` and `schemaVersion` are optional. Leave out `entryCss` for a theme
without CSS. In the default `style-tag` mode, its HTML then has no surrounding
`<main class="mh-document">` element. Set `hinagata.cssMode: none` to keep it.

In `.md-hinagata/themes/`, VS Code completes, describes, and validates the
fields of `theme.json`. Remove `$schema` from older theme files to use this
without network access.

Themes can also have these templates:

- `h4`, `h5`, `h6`, `hr`, `a`, `img`, `strong`, `em`, `code`, `mermaid`, and
  `mermaid_image`. Without them, md-hinagata uses built-in HTML, or the
  `codeblock` template for `mermaid`.
- `table`, `tr`, `th`, and `td`. Without them, tables use built-in HTML and a
  missing `table` template is reported as a warning.

Template files use the `.hinagata` extension. They are HTML with md-hinagata
Template Interpolation, not full Handlebars:

```html
<h2 id="{{id}}" class="article-heading article-heading--level2">
  {{{inner_html}}}
</h2>
```

`{{name}}` inserts escaped known values. Allowlisted `{{{name}}}` inserts
generated HTML such as `inner_html`. Helpers, partials, conditionals, loops,
unknown variables, and non-allowlisted raw insertions fall back with a template
render diagnostic. See the detailed specification in
[`docs/template-interpolation.md`](https://github.com/shm11C3/md-hinagata/blob/main/docs/template-interpolation.md).

Existing themes whose `theme.json` points to `.hbs` files keep working without
changes. `.hbs` is only a compatibility input: the syntax is the same Template
Interpolation, so templates that relied on Handlebars leniency should be updated
because those unsupported constructs fall back for the whole element.

## Workspace Trust

Workspace themes are loaded only in trusted workspaces. In untrusted workspaces, md-hinagata limits workspace theme loading while keeping the extension available.

## Current Scope

md-hinagata is in early `0.x.x` development. The current release line
covers Markdown headings, paragraphs, code blocks, blockquotes, lists, tables,
inline elements, mermaid diagram images, themed preview, CSS output modes,
workspace themes, copying HTML fragments, and exporting complete HTML pages.

The current extension is not a CMS publisher, static site generator, WYSIWYG editor, or full Markdown preview replacement.

## Links

- Repository: https://github.com/shm11C3/md-hinagata
- Requirements: https://github.com/shm11C3/md-hinagata/blob/main/docs/requirements.ja.md
- Theme schema: https://github.com/shm11C3/md-hinagata/blob/main/schemas/theme.schema.json
