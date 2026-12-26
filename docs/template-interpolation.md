# Template Interpolation Specification

md-hinagata **Template Interpolation** is the minimal syntax used to insert Markdown-derived values into theme template files. Template files use the `.hinagata` extension. md-hinagata also reads `.hbs` template files as a compatibility input, but does not support full Handlebars syntax in either.

This specification follows ADR-0005 and ADR-0006. md-hinagata's goal is not template programming; it is to let a theme control the final HTML structure for each Markdown element.

## Migration Note

Existing custom `.hbs` themes that relied on Handlebars leniency can change output after migrating to Template Interpolation. Unknown variables, path expressions, helpers, partials, conditionals, loops, and non-allowlisted raw insertions are template render errors. They are not rendered as empty strings or ignored. When one of these errors occurs, md-hinagata renders the whole element with the built-in fallback renderer.

## Supported Syntax

### Escaped Insertion

```html
{{name}}
{{ name }}
```

If `name` exists in the template context, md-hinagata inserts its scalar value as an HTML-escaped string.

### Raw Insertion

```html
{{{name}}}
{{{ name }}}
```

If `name` is an allowlisted raw template value, md-hinagata inserts it as HTML without escaping. The only allowlisted raw template value is `inner_html`. Future raw values, such as `highlighted_html`, must be added to the allowlist explicitly.

### Literal Interpolation Delimiter

```html
\{{name}}
\{{{name}}}
```

`\{{` emits literal `{{`. `\{{{` emits literal `{{{`. Closing delimiters in ordinary text, `}}` and `}}}`, have no special meaning unless an interpolation token is open.

## Template Value Names

Template value names are limited to this identifier pattern:

```txt
[A-Za-z_][A-Za-z0-9_]*
```

Examples:

```txt
text
inner_html
code
lang
id
level
```

Path expressions such as `foo.bar`, `this`, `../name`, and `name[0]` are not supported.

## Escaping

Escaped insertion applies these HTML escapes:

| Input | Output |
|---|---|
| `&` | `&amp;` |
| `<` | `&lt;` |
| `>` | `&gt;` |
| `"` | `&quot;` |
| `'` | `&#39;` |

Raw insertion does not escape output. Raw insertion is limited by the raw template value allowlist.

`raw` remains available as a compatibility value for code block templates, but new templates should prefer `{{code}}`. `{{raw}}` is valid escaped insertion. `{{{raw}}}` is not allowed.

## Parser Rules

The template parser scans left to right.

1. If it sees `\{{{`, it emits literal `{{{` and continues scanning.
2. If it sees `\{{`, it emits literal `{{` and continues scanning.
3. If it sees `{{{`, it reads until the next `}}}` as a raw insertion token.
4. If it sees `{{`, it reads until the next `}}` as an escaped insertion token.
5. Leading and trailing whitespace inside the token is trimmed.
6. If the token value name is not an identifier, rendering fails.
7. If the value name does not exist in the template context, rendering fails.
8. If the raw insertion value name is not in the raw template value allowlist, rendering fails.
9. Any other character is emitted as-is.

Handlebars constructs such as `{{#if}}`, `{{#each}}`, helpers, partials, comments, and block closes are not supported. They are not identifiers, so they produce render errors.

## Render Errors and Fallback

If a template contains any invalid token, md-hinagata does not replace only that token with an empty string or escaped text. It renders the whole target element with the built-in fallback renderer.

Render errors are returned as `template-render-error` diagnostics. VS Code shows them in the Problems panel at the failing insertion in the template file. A render stops at the first error of a template. `md-hinagata: Validate Current Theme` reports all of them, also for templates that the current document does not use.

Diagnostic messages include only:

- the template key
- a short reason
- the relevant value name or syntax kind

Diagnostic messages must not include the full template text or Markdown body. Long or multi-line syntax is shortened to the start of its first line.

A diagnostic for an invalid insertion also has a `range` with the position in the template file: `startLine`, `startColumn`, `endLine`, and `endColumn`. Lines and columns are one-based, columns count UTF-16 code units, and the end is exclusive. The range covers the whole insertion with its delimiters. For an insertion that is not closed, it covers only the opening delimiter. Only the first error in a template is reported.

Examples:

```txt
Failed to render template 'h2': unknown template value 'titel'.
Failed to render template 'p': raw insertion is not allowed for 'text'.
Failed to render template 'p': unsupported template syntax '#if text'.
```

## Examples

### Heading

```html
<h2 id="{{ id }}" class="article-heading">
  {{{ inner_html }}}
</h2>
```

### Link

```html
<a href="{{ href }}" rel="noopener">{{{ inner_html }}}</a>
```

The newline at the end of an `a`, `img`, `strong`, `em`, or `code` template file is removed, because it would appear as a space in the middle of the text.

`title` is an empty string when the Markdown link or image has none. Template Interpolation has no conditionals, so `title="{{ title }}"` then produces an empty attribute.

### Code Block

```html
<pre class="code-block"><code class="language-{{ lang }}">{{ code }}</code></pre>
```

### Literal Downstream Template Marker

```html
<p>Use \{{name}} in downstream templates.</p>
```

Output:

```html
<p>Use {{name}} in downstream templates.</p>
```
