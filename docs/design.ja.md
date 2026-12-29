# md-hinagata 設計ドキュメント

> Initial target: `0.1.0` MVP  
> Related document: `docs/requirements.ja.md`

md-hinagata は、VS Code 上で Markdown を編集し、frontmatter で指定したテーマテンプレートを使って、構造を制御した HTML fragment を生成するための開発環境である。

この設計ドキュメントは、`0.1.0` MVP を実装するためのアーキテクチャ、責務分離、データフロー、モジュール構成、API 境界を定義する。

---

## 1. 設計方針

### 1.1 基本方針

md-hinagata は、普通の Markdown プレビュー拡張ではない。

主役はプレビューではなく、**Markdown 要素をテーマテンプレートという型紙に通して、最終的な HTML 構造を制御すること**である。

```txt
Markdown + frontmatter + theme templates
  -> Rust/WASM transform core
  -> structured HTML fragment
  -> preview / copy / export
```

### 1.2 重要な判断

```txt
Markdown 編集
  VS Code 標準エディタに任せる。

Theme Manager
  左サイドバーの Webview View として実装する。

Preview
  右側の Webview Panel として実装する。

変換処理
  Rust core を WASM 経由で呼び出す。

テーマ指定
  Markdown の frontmatter に置く。

テーマ編集
  左パネルで管理し、実編集は VS Code 標準エディタで行う。
```

### 1.3 設計上の非目標

`0.1.0` では以下を作らない。

- 独自 Markdown エディタ。
- WYSIWYG エディタ。
- CMS 投稿機能。
- CLI。
- Tauri app。
- theme package import/export。
- 左パネル内の本格コードエディタ。
- preview 要素クリックから template を開く機能。
- table / image / link の完全対応。
- 高度な syntax highlight。

---

## 2. 全体アーキテクチャ

### 2.1 コンポーネント構成

```txt
VS Code Extension
  ├─ Commands
  ├─ Theme Manager View
  ├─ Preview Panel
  ├─ Transform Service
  ├─ Theme Resolver
  ├─ Document State Service
  ├─ Diagnostics Service
  └─ Frontmatter Updater

Rust/WASM Transform Core
  ├─ Frontmatter Parser
  ├─ Markdown Parser
  ├─ Theme Model
  ├─ Template Engine
  ├─ Renderer
  ├─ Sanitizer
  └─ Diagnostics

Theme Files
  ├─ theme.json
  ├─ styles.css
  └─ templates/*.hinagata
```

### 2.2 実行時データフロー

```txt
Markdown TextDocument
  ↓
VS Code Extension
  ↓ document text を取得
ThemeResolver
  ↓ workspace theme / bundled theme を読み込み
TransformService
  ↓ JSON request
Rust/WASM Core
  ↓ HTML / CSS / diagnostics
PreviewPanel
  ↓ Webview に表示
ThemeManagerView
  ↓ 現在 theme / template / warning を表示
```

### 2.3 変換フロー

```txt
1. Markdown text を受け取る
2. frontmatter を parse する
3. hinagata.theme を解決する
4. theme package を選択する
5. Markdown 本文を parse する
6. Markdown node ごとに template context を作る
7. Template Interpolation で template を render する
8. HTML fragment を組み立てる
9. 必要なら sanitize する
10. TransformResponse を返す
```

---

## 3. リポジトリ構成

`0.1.0` では以下の構成を基本とする。

```txt
md-hinagata/
  package.json
  pnpm-workspace.yaml
  Cargo.toml
  README.md
  README.ja.md
  LICENSE-MIT
  LICENSE-APACHE

  apps/
    vscode-extension/
      package.json
      tsconfig.json
      esbuild.config.ts

      src/
        extension.ts

        commands/
          copyGeneratedHtmlCommand.ts
          selectThemeCommand.ts

        panels/
          previewPanel.ts

        views/
          themeEditorViewProvider.ts

        services/
          transformService.ts
          themeResolver.ts
          documentStateService.ts
          diagnosticsService.ts
          workspaceTrustService.ts

        frontmatter/
          updateFrontmatter.ts

        utils/
          debounce.ts
          webviewHtml.ts
          uri.ts

      media/
        preview/
          main.ts
          styles.css

        theme-editor/
          main.ts
          styles.css

      resources/
        md-hinagata.svg

  crates/
    md-hinagata-core/
      Cargo.toml
      src/
        lib.rs
        transform.rs
        frontmatter.rs
        markdown.rs
        theme.rs
        template.rs
        renderer.rs
        sanitize.rs
        diagnostics.rs
        error.rs

    md-hinagata-wasm/
      Cargo.toml
      src/
        lib.rs

  themes/
    default/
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

  examples/
    basic/
      sample.md
      expected.html

  schemas/
    theme.schema.json
    frontmatter.schema.json

  docs/
    requirements.ja.md
    design.ja.md
```

### 3.1 命名方針

```txt
Product name:
  md-hinagata

Repository name:
  md-hinagata

Frontmatter namespace:
  hinagata

Workspace config directory:
  .md-hinagata

Rust core crate:
  md-hinagata-core

Rust WASM crate:
  md-hinagata-wasm
```

---

## 4. VS Code Extension 設計

### 4.1 責務

VS Code Extension は、VS Code との接続を担当する。

具体的な責務は以下である。

- 拡張の起動。
- コマンド登録。
- 左サイドバー Theme Manager の表示。
- 右 Preview Panel の表示。
- Markdown TextDocument の監視。
- theme file の監視。
- workspace theme / bundled theme の読み込み。
- Rust/WASM core の呼び出し。
- frontmatter の更新。
- 生成 HTML のコピー。
- diagnostics の表示。

逆に、Markdown 変換そのものは担当しない。

### 4.2 `extension.ts`

`extension.ts` は拡張の entrypoint である。

責務は最小限にする。

```txt
extension.ts
  - activate
  - deactivate
  - service の生成
  - command の登録
  - view provider の登録
  - event listener の登録
```

疑似コード。

```ts
export function activate(context: vscode.ExtensionContext) {
  const documentStateService = new DocumentStateService();
  const themeResolver = new ThemeResolver(context);
  const transformService = new TransformService(context);
  const diagnosticsService = new DiagnosticsService();

  const previewPanel = new PreviewPanel(
    context,
    transformService,
    themeResolver,
    documentStateService,
    diagnosticsService
  );

  const themeEditorViewProvider = new ThemeEditorViewProvider(
    context,
    themeResolver,
    documentStateService,
    diagnosticsService
  );

  registerCommands(context, {
    previewPanel,
    themeResolver,
    documentStateService,
  });

  registerDocumentWatchers(context, {
    previewPanel,
    documentStateService,
  });
}
```

### 4.3 Commands

`0.1.0` で登録するコマンド。

```txt
md-hinagata.openPreview
md-hinagata.copyGeneratedHtml
md-hinagata.selectTheme
md-hinagata.createThemeFromDefault
```

`0.3.0` までに追加した command。

```txt
md-hinagata.openThemeFile
md-hinagata.exportDiagramImages
md-hinagata.exportFullHtml
```

`0.4.0` で追加する command。

```txt
md-hinagata.validateTheme
md-hinagata.createMissingTemplate
md-hinagata.openGeneratedHtml
```

将来候補。

```txt
md-hinagata.openCurrentTheme
md-hinagata.duplicateTheme
```

### 4.4 Theme Manager View

左サイドバーの Webview View として実装する。

```txt
views/
  themeEditorViewProvider.ts
```

#### 4.4.1 役割

Theme Manager は、現在の Markdown 文書に対するテーマ状態を表示する。

表示内容。

```txt
Current Document
  Theme: default
  Output: fragment
  CSS: style-tag

Theme Files
  theme.json
  styles.css

Templates
  h1.hinagata
  h2.hinagata
  h3.hinagata
  p.hinagata
  codeblock.hinagata
  blockquote.hinagata
  ul.hinagata
  ol.hinagata
  li.hinagata

Actions
  Open Preview
  Copy Generated HTML
  Select Theme
  Create Theme from Default

Diagnostics
  Unknown theme
  Missing template
  Template render error
```

#### 4.4.2 編集方針

左パネル内に本格的な editor は置かない。

テンプレートや CSS の実編集は VS Code 標準エディタで行う。

```txt
左パネルで h2.hinagata をクリック
  -> VS Code 標準エディタで templates/h2.hinagata を開く
  -> 保存
  -> preview 更新
```

#### 4.4.3 Webview message

Theme Manager Webview から Extension Host へ送る message。

```ts
type ThemeManagerMessage =
  | { type: "openPreview" }
  | { type: "copyGeneratedHtml" }
  | { type: "selectTheme" }
  | { type: "openThemeFile"; path: string }
  | { type: "openTemplate"; templateKey: string };
```

Extension Host から Theme Manager Webview へ送る state。

```ts
type ThemeManagerState = {
  activeDocumentPath?: string;
  frontmatter?: {
    theme?: string;
    output?: string;
    cssMode?: string;
    lineBreakMode?: string;
  };
  resolvedTheme?: {
    id: string;
    name: string;
    version: string;
    source: "workspace" | "bundled";
  };
  resolvedCssMode?: "none" | "separate" | "style-tag" | "inline";
  resolvedLineBreakMode?: "markdown" | "br" | "wbr";
  templates: Array<{
    key: string;
    path: string;
    exists: boolean;
  }>;
  diagnostics: Diagnostic[];
};
```

### 4.5 Preview Panel

右側の Webview Panel として実装する。

```txt
panels/
  previewPanel.ts
```

#### 4.5.1 役割

- 変換後 HTML を表示する。
- `TransformResponse.html` に含まれる theme CSS を表示に反映する。
- diagnostics がある場合は簡易表示する。
- Markdown 変更時に再描画する。
- theme file 保存時に再描画する。

#### 4.5.2 Preview HTML の構成

Webview には以下を送る。

```ts
type PreviewState = {
  html: string;
  diagnostics: Diagnostic[];
};
```

Webview 側では以下のように描画する。

```html
<div id="diagnostics"></div>
<!-- TransformResponse.html is inserted here as-is. -->
```

Preview は `TransformResponse.css` を別の `<style>` として注入しない。
theme CSS は Rust core が `TransformResponse.html` 内に組み込む。
CSS output mode は Rust core が適用する。VS Code extension は generated HTML を Copy 専用に後処理しない。

#### 4.5.3 更新タイミング

```txt
Markdown document changed
  -> debounce 300ms
  -> transform
  -> preview update

Markdown document saved
  -> transform
  -> preview update

Theme file saved
  -> reload theme
  -> transform
  -> preview update

Theme selected
  -> update frontmatter
  -> transform
  -> preview update
```

### 4.6 Transform Service

```txt
services/
  transformService.ts
```

#### 4.6.1 役割

- Rust/WASM module を初期化する。
- TransformRequest を作る。
- `transform_markdown` を呼び出す。
- TransformResponse を TypeScript 側に返す。
- 最新の生成 HTML を cache する。

#### 4.6.2 WASM 呼び出し方針

`0.1.0` では JSON 入出力でよい。

```ts
const response = await wasm.transformMarkdownJson(request);
```

最適化は後回し。

将来、巨大文書で重くなった場合は worker 化する。

### 4.7 Theme Resolver

```txt
services/
  themeResolver.ts
```

#### 4.7.1 役割

- frontmatter の theme id から theme package を読み込む。
- workspace theme と bundled theme を探索する。
- `theme.json`、`styles.css`、`templates/*.hinagata` を読み込む。
- Rust core に渡せる `ThemePackage` を作る。

#### 4.7.2 探索順

`0.1.0` の探索順。

```txt
1. workspace/.md-hinagata/themes/{themeId}
2. bundled themes/{themeId}
```

将来候補。

```txt
3. user configured theme paths
4. global user theme directory
```

#### 4.7.3 ThemeSource

```ts
type ThemeSource = "workspace" | "bundled";
```

ThemePackage。

```ts
type ThemePackage = {
  id: string;
  name: string;
  version: string;
  source: ThemeSource;
  css?: string;
  templates: Record<string, string>;
  manifest: ThemeManifest;
};
```

### 4.8 Document State Service

```txt
services/
  documentStateService.ts
```

#### 4.8.1 役割

- active Markdown document を管理する。
- 現在の TransformResponse を保持する。
- 現在の generated HTML を保持する。
- 現在の resolved theme を保持する。
- Theme Manager と Preview Panel に state を共有する。

State 例。

```ts
type DocumentState = {
  documentUri?: vscode.Uri;
  markdown?: string;
  frontmatter?: FrontmatterState;
  resolvedThemeId?: string;
  resolvedCssMode?: "none" | "separate" | "style-tag" | "inline";
  resolvedLineBreakMode?: "markdown" | "br" | "wbr";
  generatedHtml?: string;
  css?: string;
  diagnostics: Diagnostic[];
  lastTransformedAt?: number;
};
```

### 4.9 Diagnostics Service

```txt
services/
  diagnosticsService.ts
```

#### 4.9.1 役割

- Rust core から返された diagnostics を受け取る。
- Theme Manager に表示する。
- VS Code Problems への表示は `diagnostics/problemsPublisher.ts` が担当する。

---

## 5. Rust/WASM Core 設計

### 5.1 責務

Rust core は、Markdown と theme package を受け取り、HTML fragment を返す純粋な変換エンジンである。

責務。

- frontmatter parse。
- Markdown parse。
- theme manifest validation。
- template render。
- HTML fragment generation。
- diagnostics generation。
- optional sanitize。

非責務。

- VS Code API 操作。
- ファイル読み込み。
- workspace theme 探索。
- Webview 操作。
- Clipboard 操作。

### 5.2 Public API

TypeScript との境界では JSON を使う。

```ts
type TransformRequest = {
  markdown: string;
  themes: ThemePackage[];
  defaultThemeId?: string;
  options?: TransformOptions;
  diagramImages?: DiagramImage[];
};

type DiagramImage = {
  index: number;
  source: string;
  src: string;
  alt?: string;
  width?: number;
  height?: number;
};

export type TransformOptions = {
  sanitize?: boolean;
  allowRawHtml?: boolean;
  fullDocument?: { fallbackTitle: string };
};

type TransformResponse = {
  html: string;
  css?: string;
  resolvedThemeId: string;
  resolvedCssMode: "none" | "separate" | "style-tag" | "inline";
  resolvedLineBreakMode: "markdown" | "br" | "wbr";
  resolvedDiagramMode: "source" | "image";
  frontmatter?: ParsedFrontmatter;
  diagnostics: Diagnostic[];
  diagrams?: DiagramSource[];
};

type DiagramSource = {
  index: number;
  source: string;
};
```

Rust 側の概念。

```rust
pub struct TransformRequest {
    pub markdown: String,
    pub themes: Vec<ThemePackage>,
    pub default_theme_id: Option<String>,
    pub options: TransformOptions,
    pub diagram_images: Vec<DiagramImage>,
}

pub struct TransformResponse {
    pub html: String,
    pub css: Option<String>,
    pub resolved_theme_id: String,
    pub resolved_css_mode: CssOutputMode,
    pub resolved_line_break_mode: LineBreakMode,
    pub resolved_diagram_mode: DiagramMode,
    pub frontmatter: Option<ParsedFrontmatter>,
    pub diagnostics: Vec<Diagnostic>,
    pub diagrams: Vec<DiagramSource>,
}
```

### 5.3 WASM Bridge

```txt
crates/md-hinagata-wasm/src/lib.rs
```

WASM crate は薄くする。

責務は以下だけ。

```txt
JS value を受け取る
  -> serde で TransformRequest に変換
  -> md-hinagata-core::transform を呼ぶ
  -> TransformResponse を JS value として返す
```

疑似コード。

```rust
#[wasm_bindgen(js_name = transformMarkdownJson)]
pub fn transform_markdown_json(input: JsValue) -> Result<JsValue, JsValue> {
    console_error_panic_hook::set_once();

    let request: TransformRequest = serde_wasm_bindgen::from_value(input)
        .map_err(to_js_error)?;

    let response = md_hinagata_core::transform(request)
        .map_err(to_js_error)?;

    serde_wasm_bindgen::to_value(&response)
        .map_err(to_js_error)
}
```

### 5.4 Core module 構成

```txt
crates/md-hinagata-core/src/
  lib.rs
  transform.rs
  frontmatter.rs
  markdown.rs
  theme.rs
  template.rs
  renderer.rs
  sanitize.rs
  diagnostics.rs
  error.rs
```

#### `transform.rs`

変換処理の orchestration を担当する。

```txt
parse frontmatter
resolve theme
parse markdown
render markdown nodes
sanitize
return response
```

#### `frontmatter.rs`

- Markdown 先頭の YAML frontmatter を抽出する。
- `hinagata.theme` を読む。
- `hinagata.output` を読む。
- `hinagata.cssMode` を読む。
- `hinagata.lineBreakMode` を読む。
- `hinagata.diagrams` を読む。
- frontmatter を除いた Markdown body を返す。

#### `markdown.rs`

- Markdown parser を呼ぶ。
- Markdown AST または node sequence を作る。
- `0.1.0` 対象要素だけを renderer に渡す。

#### `theme.rs`

- ThemePackage を定義する。
- ThemeManifest を定義する。
- theme id を解決する。
- template の存在チェックを行う。

#### `template.rs`

- md-hinagata Template Interpolation を実装する。
- `{{name}}` と許可済み `{{{name}}}` を template context から render する。
- 非対応構文、未知の変数、許可されていない raw 挿入を render error として扱う。

#### `renderer.rs`

- Markdown node を template context へ変換する。
- block ごとの template を呼ぶ。
- HTML fragment を組み立てる。

#### `sanitize.rs`

- `allowRawHtml` や `sanitize` option に応じて HTML を処理する。
- `0.1.0` では最小実装でよい。

#### `diagnostics.rs`

- Diagnostic の型を定義する。
- diagnostic code を定義する。
- warning / error を集約する。

---

## 6. Frontmatter 設計

### 6.1 基本形式

```md
---
hinagata:
  theme: default
  output: fragment
---

# Title

Body text.
```

### 6.2 対応 key

`0.1.0` では以下だけ対応する。

```yaml
hinagata:
  theme: string
  output: fragment
  cssMode: style-tag | inline | separate | none
  lineBreakMode: markdown | br | wbr
  diagrams: source | image
```

frontmatter schema は `schemas/frontmatter.schema.json` に置く。この schema は frontmatter YAML の中身だけを表し、Markdown 本文や `---` delimiter は含めない。

Rust core の frontmatter parser は `hinagata` namespace の block mapping と対応 key だけを読み取る。`hinagata` 外の document metadata は変換対象外であり、Rust core はその YAML 妥当性を検証しない。`hinagata` block 内の未対応 key は将来の schema 拡張余地として無視する。対応 key の値は文字列 scalar だけを受け入れ、空値や nested value は invalid frontmatter として扱う。
文字列 scalar は外側の single quote / double quote を外して読むが、YAML escape sequence の展開は行わない。line comment と trailing comment は許可し、quote 内の `#` は値として扱う。
同じ対応 key が `hinagata` block 内で重複した場合は、silent override せず invalid frontmatter として扱う。`hinagata` namespace が複数回出た場合も invalid frontmatter として扱う。
`hinagata` namespace がない frontmatter は md-hinagata choices がないものとして扱い、invalid frontmatter にはしない。`hinagata` block に未対応 key だけがある場合も、将来の schema 拡張余地として diagnostic なしで扱う。
`hinagata` namespace は top-level key とし、対応 child key はそれより深い space indentation に置く。indentation に tab を使った frontmatter は invalid frontmatter として扱う。

VS Code 拡張は Markdown 先頭の frontmatter 内だけで補完を出す。`hinagata:` は `theme` と `output` を含む snippet として挿入し、既存 `hinagata` block がある場合は重複させない。`hinagata.theme` の値候補は `ThemeResolver.listSelectableThemes()` から取得し、trusted workspace の境界は既存の theme 解決と同じにする。
`hinagata.lineBreakMode` の値候補は `markdown`、`br`、`wbr` とする。
`hinagata.diagrams` の値候補は `source`、`image` とする。

### 6.3 theme 解決

```txt
frontmatter.hinagata.theme がある
  -> 指定 theme を使う

frontmatter.hinagata.theme がない
  -> defaultThemeId を使う

指定 theme が見つからない
  -> default theme に fallback
  -> UNKNOWN_THEME diagnostic を返す
```

### 6.4 Select Theme の挙動

`md-hinagata.selectTheme` は、現在の Markdown 文書の frontmatter を更新する。

frontmatter がない場合。

```md
# Before

# Title
```

```md
# After

---
hinagata:
  theme: corporate
  output: fragment
---

# Title
```

既存 frontmatter がある場合。

```md
---
title: Article
---

# Title
```

```md
---
title: Article
hinagata:
  theme: corporate
  output: fragment
---

# Title
```

### 6.5 更新時の注意

- 壊れた YAML は自動修復しない。
- 壊れた YAML を検出した場合は warning を出す。
- 既存の frontmatter key をできるだけ保持する。
- `hinagata.theme` だけを更新する。

---

## 7. Theme 設計

### 7.1 Theme directory

Workspace theme。

```txt
project/
  .md-hinagata/
    themes/
      corporate/
        theme.json
        styles.css
        templates/
          h1.hinagata
          h2.hinagata
          p.hinagata
          codeblock.hinagata
```

Bundled theme。

```txt
md-hinagata/
  themes/
    default/
      theme.json
      styles.css
      templates/
        h1.hinagata
        h2.hinagata
        p.hinagata
```

### 7.2 `theme.json`

`0.1.0` の schema。

```json
{
  "schemaVersion": "0.1",
  "id": "default",
  "name": "Default",
  "version": "0.1.0",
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

JSON Schema は `schemas/theme.schema.json` で管理する。`0.4.0` 以降の extension は build のたびに
`dist/` へ copy して VSIX に同梱し、
`contributes.jsonValidation` で `.md-hinagata/themes/*/theme.json` に適用する。`$schema` があると VS Code は
そちらを優先して download するため、bundled theme と example theme には書かない。
template key と値の一覧が Rust core と一致することは、core の test で確認する。

### 7.3 Template key

`0.1.0` で対応する template key。

```txt
h1
h2
h3
p
codeblock
blockquote
ul
ol
li
```

`0.3.0` で追加した template key。どれも任意で、theme になくても
`missing-template` は出さない。

```txt
h4
h5
h6
hr
a
img
strong
em
code
```

GFM table を変換するための template key。

```txt
table
tr
th
td
```

`thead` と `tbody` は renderer が固定で出力する wrapper で、template key ではない。

mermaid diagram を変換するための template key。どちらも任意で、theme になくても
`missing-template` は出さない。

```txt
mermaid
mermaid_image
```

### 7.4 Template variables

template file の正式な拡張子は `.hinagata` とする。`.hbs` は既存 theme のための
互換入力として読み込み、runtime の非推奨警告は出さない。どちらの拡張子でも、対応構文は
full Handlebars ではなく md-hinagata の Template Interpolation に限定する。
詳細な構文と parser rules は `docs/template-interpolation.md` に記載する。

#### heading

対象。

```txt
h1
h2
h3
h4
h5
h6
```

Context。

```json
{
  "id": "section-title",
  "level": 2,
  "text": "Section Title",
  "inner_html": "Section Title"
}
```

Template 例。

```html
<h2 id="{{id}}" class="ms-heading ms-heading--h2">
  {{{inner_html}}}
</h2>
```

`id` は見出しテキストから生成する。英字は小文字化し、Unicode の文字と数字（日本語を含む）は残し、
それ以外の連続した文字は `-` 1 つにまとめる。文字と数字が残らない場合は `section` とする。
同じ文書内で `id` が重複した場合は、後に出現する見出しへ `-1`、`-2` のように
未使用の連番を付ける。連番は level に関係なく、文書に出現する順に割り当てる。

#### hr

Context は空。template では値を挿入できない。

Template 例。

```html
<hr class="ms-thematic-break" />
```

#### inline 要素

`a`、`img`、`strong`、`em`、`code` の Context。`code` は inline code 用で、code block には
`codeblock` を使う。

```txt
a                -> href, title, text, inner_html
img              -> src, alt, title
strong, em, code -> text, inner_html
```

Template 例。

```html
<a href="{{href}}" target="_blank" rel="noopener">{{{inner_html}}}</a>
```

- inline template は heading、paragraph、list item、table cell など、inline 要素が現れる
  すべての場所に適用する。`inner_html` には、描画済みの内側の inline template が入る。
- `href` と `src` は検査済みの URL とし、許可しない scheme の場合は空文字にする。
- `title` は Markdown で指定がない場合に空文字とする。Template Interpolation に条件分岐は
  ないため、`title="{{title}}"` と書くと空の属性が残る。built-in HTML は属性自体を省く。
  この差で出力が変わらないように、bundled `default` theme は `a` と `img` の template を持たない。
- template file 末尾の改行は取り除く。残すと、文中に空白として表示されるためである。

#### paragraph

Context。

```json
{
  "text": "Body text.",
  "inner_html": "Body text."
}
```

Template 例。

```html
<p class="ms-paragraph">
  {{{inner_html}}}
</p>
```

#### codeblock

Context。

```json
{
  "lang": "ts",
  "raw": "const message = \"hello\";",
  "code": "const message = \"hello\";"
}
```

Template 例。

```html
<pre class="ms-codeblock"><code class="language-{{lang}}">{{code}}</code></pre>
```

`0.1.0` では syntax highlight は行わない。

#### blockquote

Context。

```json
{
  "inner_html": "<p>Quoted text.</p>"
}
```

Template 例。

```html
<blockquote class="ms-blockquote">
  {{{inner_html}}}
</blockquote>
```

#### list

Context。

```json
{
  "inner_html": "<li>Item</li>"
}
```

Template 例。

```html
<ul class="ms-list ms-list--unordered">
  {{{inner_html}}}
</ul>
```

```html
<ol class="ms-list ms-list--ordered">
  {{{inner_html}}}
</ol>
```

#### li

Context。

```json
{
  "inner_html": "Item"
}
```

Template 例。

```html
<li class="ms-list-item">
  {{{inner_html}}}
</li>
```

#### table

GFM table は `table`、`tr`、`th`、`td` の 4 つの template で描画する。
header 行は `<thead>` 内の `tr` と `th`、本文行は `<tbody>` 内の `tr` と `td` になる。
`<thead>` と `<tbody>` は renderer が固定で出力し、theme から差し替えることはできない。
theme に `thead` や `tbody` の template を定義しても使用しない。
本文行がない場合、`<tbody>` は出力しない。

`table`、`tr` の Context。

```json
{
  "inner_html": "<tr><th>Name</th></tr>"
}
```

`th`、`td` の Context。`align` は列の配置で、`""`、`"left"`、`"center"`、`"right"` のいずれか。

```json
{
  "align": "center",
  "text": "Name",
  "inner_html": "<strong>Name</strong>"
}
```

Template 例。

```html
<th class="ms-table__cell ms-align-{{align}}">{{{inner_html}}}</th>
```

cell 内の改行には `hinagata.lineBreakMode` を適用しない。

#### mermaid / mermaid_image

info string の最初の token がちょうど `mermaid` の fenced code block は mermaid block として扱う。
Rust core は diagram を描画しない。判断の背景は
`docs/adr/0009-mermaid-blocks-in-the-core-rendering-in-the-extension.md` に記録する。

画像を使うのは、document frontmatter で `hinagata.diagrams: image` を指定した文書だけである。
既定の `source` では、core は `diagrams` を返さず `diagramImages` を無視するため、出力は従来と同じになる。
未対応の値は `unsupported-diagram-mode` warning を出して `source` として扱う。
解決した値は `TransformResponse.resolvedDiagramMode` で返す。

`image` のとき、`TransformResponse.diagrams` は、文書中の mermaid block を入れ子の block も含めて文書順に
`{ index, source }` で返す。`index` は mermaid block の中での 0 始まりの位置、`source` は
escape 前の fence 内容である。mermaid block がない場合は省略する。

呼び出し側が diagram を画像として描画した場合は、`TransformRequest.diagramImages` に
`{ index, source, src, alt?, width?, height? }` を渡す。core は `index` が同じ block に対応付け、
`source` がその block の現在の source と一致するときだけ画像を使う。一致しない entry、
対応する block がない entry は無視する。`src` は Markdown の link / image と同じ URL scheme の
規則で検証し、空または安全でない場合は `invalid-diagram-image` warning を出してソース表示に戻す。

画像がない mermaid block の Context。`mermaid` template がない theme では、`lang` を `mermaid` とした
`codeblock` として描画するため、既存 theme の出力は変わらない。

```json
{
  "code": "graph TD\n  A --> B"
}
```

Template 例。

```html
<pre class="mermaid">{{code}}</pre>
```

画像がある mermaid block の Context。`alt` を省略した場合は `Diagram` になる。`width` と `height` を
省略した場合は空文字になる。`mermaid_image` template がない theme では、built-in の
`<img src="…" alt="…" width="…" height="…" />` を出力する（省略した属性は出力しない）。

```json
{
  "code": "graph TD\n  A --> B",
  "src": "article.assets/mermaid-1a2b.png",
  "alt": "Diagram",
  "width": 640,
  "height": 320
}
```

Template 例。

```html
<figure class="ms-diagram"><img src="{{src}}" alt="{{alt}}" width="{{width}}" height="{{height}}" /></figure>
```

VS Code extension 側の描画は 9.4 に記載する。

### 7.5 Escape policy

原則。

```txt
{{text}}
  escaped plain text

{{code}}
  escaped code text

{{{inner_html}}}
  Markdown から生成済みの HTML

\{{name}}
  literal `{{name}}` text
```

`{{{ }}}` を許可する変数は限定する。`0.1.0` では `inner_html` を許可し、
syntax highlight などで追加する raw template value は明示的に許可リストへ追加する。
codeblock の `raw` は compatibility のため `{{raw}}` による escaped insertion として残すが、
新しい template 例では `{{code}}` を推奨する。`{{{raw}}}` は許可しない。

`\{{` と `\{{{` は interpolation を開始せず、literal の `{{` と `{{{` として出力する。
通常テキスト中の closing delimiter は、interpolation が開いていない限り特別扱いしない。

delimiter 内の空白は許可する。`{{ text }}` と `{{{ inner_html }}}` は
`{{text}}` と `{{{inner_html}}}` と同じ意味として扱う。
template value name は `[A-Za-z_][A-Za-z0-9_]*` に限定する。

helper、partial、`{{#if}}`、`{{#each}}` などの非対応構文、未知の変数、
許可されていない `{{{ }}}` は `template-render-error` とし、対象要素は
built-in fallback renderer で変換する。
template 内の interpolation token が 1 つでも invalid な場合、その token だけを
空文字や escaped text に置き換えず、対象要素全体を fallback する。
`template-render-error` の diagnostic message には template key、短い理由、
該当する value name または構文種別を含める。template 全文や Markdown 本文は含めない。
長い構文や複数行の構文は、先頭行の始めだけを引用する。
`range` には template file 内の位置を入れる。行と列は 1 始まり、列は UTF-16 code unit で数え、終端は含まない。
範囲は delimiter を含む token 全体とし、閉じていない token では開始 delimiter だけとする。

`0.1.0` で raw HTML は default off。

---

## 8. Renderer 設計

### 8.1 基本方針

Renderer は Markdown node を HTML に直接変換しない。

まず template context を作り、theme の template に渡す。

```txt
Markdown heading node
  -> HeadingContext
  -> h2.hinagata
  -> HTML
```

### 8.2 fallback policy

template が存在しない場合。

```txt
1. diagnostic MISSING_TEMPLATE を出す
2. default built-in rendering を使う
```

例。

```txt
theme に blockquote template がない
  -> warning
  -> <blockquote>...</blockquote> で fallback
```

`0.1.0` では fallback を入れる。テンプレート不足で完全に変換不能にしない。

`blockquote`、`ul`、`ol`、`li` の fallback は、描画済みの子要素を built-in tag で囲んで作る。
子要素は container に template があるかどうかに関係なく、同じ経路で一度だけ描画する。
そのため heading `id`、escape、`lineBreakMode`、子要素の template は container の
fallback 内でも同じように適用される。

`table` template がない場合は、`tr`、`th`、`td` の template も使わず table 全体を
built-in HTML で出力する。

### 8.3 unsupported Markdown elements

未対応要素は、次のいずれかで処理する。

```txt
A. CommonMark default HTML に fallback
B. plain text として出す
C. diagnostic を出して無視する
```

`0.1.0` では A を基本とする。

### 8.4 output mode

`0.1.0` では `fragment` のみ対応する。

```txt
fragment
  自己完結した HTML fragment を返す。
  theme CSS がある場合は <style> tag と document root を含める。
```

`0.3.0` では、`TransformOptions.fullDocument` を指定した変換だけが完全な HTML page を返す。
`Export Full HTML` command が使う。Preview と Copy は fragment のまま変えない。

```txt
<!DOCTYPE html> / charset / viewport / <title> / <style> を持つ組み込みの page に、
fragment と同じ <main class="mh-document"> を入れる。
```

- `<title>` は最上位の最初の見出しの text とし、見出しがなければ `fallbackTitle`（file 名）を使う。
- CSS は `cssMode` に従う。page を 1 file で完結させるため、`separate` の CSS も `<head>` に入れる。
- `TransformResponse.css` は返さない。
- 文書の言語は分からないので、`lang` は付けない。

将来候補。

```txt
frontmatter の output: full
theme が任意で持つ document.hinagata
```

### 8.5 CSS output mode

`0.2.0` では `hinagata.cssMode` で CSS output mode を選ぶ。省略時は `style-tag` とし、`0.1.1` の Generated HTML と Copy Generated HTML の互換性を保つ。
`cssMode` は frontmatter の値だけで決まり、`0.2.0` では VS Code setting や command argument で上書きしない。
`Copy HTML with Style Tag` や `Copy HTML with Inlined CSS` のような一時出力 command は、`0.2.0` の初期実装には含めない。
未対応または不正な `cssMode` は warning diagnostic を返し、`style-tag` として扱う。

```txt
none
  TransformResponse.html は document root を含むが CSS は含めず、TransformResponse.css も返さない。

separate
  HTML と CSS を分けて返す。TransformResponse.html は document root を含むが CSS は含めず、TransformResponse.css に CSS を残す。

style-tag
  CSS を <style> tag として Generated HTML に含める。

inline
  CSS を各 HTML 要素の style 属性へ展開した Generated HTML を返す。TransformResponse.css は返さない。
```

`inline` で表現できない CSS rule や selector は warning diagnostic を返し、変換は継続する。対応できる declaration だけを `style` 属性へ適用し、unsupported CSS を silent drop しない。

`0.2.0` の inline selector 対応範囲は以下に限定する。

```txt
Supported:
  p
  .article-body
  #intro
  p.article-body
  h2#intro
  .mh-document p
  h1, h2
  existing style attribute merge

Warning:
  pseudo class / pseudo element
  attribute selector
  child / sibling combinator
  @media / @supports / @keyframes
  external import
  CSS variable resolution

Supported without normalization:
  shorthand declarations such as margin, padding, border

Ignored:
  CSS comments
```

Inline declaration conflicts follow a small CSS cascade model:

```txt
1. Higher specificity wins.
2. If specificity is equal, the later declaration in theme CSS wins.
3. Existing style attributes in generated HTML are stronger than theme CSS and are preserved.
4. !important declarations are stronger than normal declarations, but do not override existing style attribute declarations marked !important.
```

### 8.6 paragraph line break mode

`hinagata.lineBreakMode` は paragraph AST 内の `SoftBreak` を Generated HTML
へどう出力するかを選ぶ。省略時は既存出力と互換な `markdown` とする。
未対応または不正な値は `unsupported-line-break-mode` warning を返し、
`markdown` に fallback する。

```txt
markdown
  SoftBreak -> "\n"
  LineBreak -> "<br />\n"

br
  SoftBreak -> "<br />\n"
  LineBreak -> "<br />\n"

wbr
  SoftBreak -> "<wbr />"
  LineBreak -> "<br />\n"
```

`LineBreak` は、行末の半角 space 2 個または backslash で author が明示した
Markdown hard break であるため、すべての mode で `<br />` を維持する。
`wbr` の `SoftBreak` は、source newline 由来の空白を残すと通常の空白による
折り返しと同じになるため、追加の whitespace を出力しない。

適用対象は paragraph block の `inner_html` とする。tight list item、table cell、
code block、heading など paragraph 以外の内部改行には適用しない。theme が
`{{text}}` だけを使う場合は plain text のままであり、`<br />` / `<wbr />` を
受け取るには paragraph template が `{{{inner_html}}}` を出力する必要がある。

CSS `white-space: pre-line` は使用しない。template の整形用 newline が text node
として描画され、paragraph 開始直後の意図しない空行や HTML formatter 依存を
生むためである。また `.mh-paragraph` など theme 固有 class を使った HTML
post-processing も行わない。

---

## 9. Preview 設計

### 9.1 Webview policy

Preview は Webview Panel で表示する。

```txt
VS Code Markdown editor
  left / center

md-hinagata Preview
  beside editor
```

### 9.2 CSS handling

Preview は `TransformResponse.html` をそのまま表示する。
`TransformResponse.css` を preview 専用に別注入しない。

```ts
webview.postMessage({
  type: "update",
  html: response.html,
  diagnostics: response.diagnostics,
});
```

### 9.3 Generated HTML cache

Copy Generated HTML では、最後に変換した HTML を使う。

```txt
TransformResponse.html
  -> DocumentState.generatedHtml
  -> PreviewPanel
  -> GeneratedHtmlView
  -> clipboard
```

Theme CSS は Rust core が `TransformResponse.html` 内の `<style>` tag として組み込む。
Preview と Copy Generated HTML は同じ `DocumentState.generatedHtml` を使い、Preview-only styling context を持たない。
例外は VS Code 設定 `md-hinagata.previewBackground` の背景色で、PreviewPanel が generated HTML より前に `body` の rule を `@layer` に入れて置く。theme CSS の `body` 背景指定は `@layer` や `:where()` の中でも優先され、generated HTML は変わらない。
Preview は active generated HTML に含まれる `<style>` tag と `style` 属性を CSP で許可し、Copy Generated HTML と同じ自己完結 fragment の見た目を確認できるようにする。
`cssMode: inline` も同じ flow を使い、Copy command 専用の後処理ではなく `TransformResponse.html` の生成形式として扱う。

theme の file が CRLF でも、Rust core は HTML と CSS を LF で返す。
`Open Generated HTML` は `TextDocumentContentProvider` による仮想 document を1つだけ使う。
この editor に focus しても、現在の Markdown document は変わらない。

現在の状態が stale の場合は、copy 前に再変換する。

### 9.4 Diagram images

`hinagata.diagrams: image` の文書では、次の順に処理する。

```txt
1回目の transform
  -> TransformResponse.diagrams
  -> DiagramImageService.resolve
       既存の画像 -> DiagramImage
       画像がない図 -> pending
  -> 画像があれば diagramImages 付きで 2回目の transform
  -> DocumentState (pending と画像 directory を含む)
  -> Preview が pending の図を描画
  -> DiagramImageService.storeImage
  -> 再変換
```

- 画像は `{document}.assets/mermaid-{hash}.png`（または `.svg`）に書き出す。`{document}` は file 名から `.md` を
  除いたもので、`.markdown` など他の拡張子は残す（同名の文書と directory を共有しないため）。hash は source、形式、倍率、
  mermaid の version から作るため、変わらない図は描画し直さない。
- 描画は Preview Webview で動く `media/preview/diagramRenderer.ts` が行う。script は source を message で
  受け取り、表示中の HTML は読まない。mermaid の `securityLevel` は `strict` に固定する。
- Preview の設定は図の状態で変わる。

| 状態 | `enableScripts` | `img-src` | `localResourceRoots` |
|---|---|---|---|
| 図の画像なし | `false` | Webview resource | なし |
| 画像を表示 | `false` | Webview resource | 画像 directory |
| 未描画の図あり | `true` | 上記と `data:` | 上記と `dist/webview` |

- 相対 `src` は、文書の directory を指す `<base href>` で解決する。生成 HTML は書き換えない。
- 描画または書き込みに失敗した図はソース表示のままにし、warning を出す。mermaid の message は図の source を
  含むことがあるため、理由の種類と行番号だけを使う。失敗した図は export command を実行するまで再試行しない。
- 編集中に作った古い版の画像は、その session で書き出したものだけを自動で削除する。それ以外の未使用画像は
  export command が削除する。どちらも `mermaid-{hash}` の形式の file だけを対象にする。

---

## 10. Security 設計

### 10.1 基本方針

md-hinagata は Markdown、HTML、CSS、template を扱うため、攻撃面が広い。

`0.1.0` でも最低限の制限を入れる。

### 10.2 raw HTML

`0.1.0` では raw HTML は default off。

```txt
allowRawHtml: false
```

Markdown 内の raw HTML は escape または無視する。

### 10.3 Webview CSP

Preview と Theme Manager の Webview には CSP を設定する。

基本方針。

```txt
script-src は nonce 付き script のみ
Theme Manager の style-src は Webview local resource と nonce style のみ
Preview の active generated HTML では generated HTML 内の `<style>` tag と `style` 属性を許可する
img-src は https と data を必要に応じて許可
```

`0.1.0` では外部 script は許可しない。

### 10.4 Workspace Trust

Workspace theme は、信頼済み workspace でのみ有効にする。

```txt
Trusted workspace
  workspace theme を許可

Untrusted workspace
  bundled theme のみ許可
  workspace theme は無効
  raw HTML は無効
```

### 10.5 localResourceRoots

Webview の `localResourceRoots` は必要最小限にする。

```txt
extension media directory
bundled theme assets directory
```

Preview で図の画像を扱う場合の設定は 9.4 に記載する。

`0.1.0` では theme assets は扱わない。したがって extension media のみに絞れる。

### 10.6 Sanitize

`0.1.0` では最低限の sanitize を行う。

将来的には theme ごとの sanitize policy を検討する。

---

## 11. Diagnostics 設計

### 11.1 Diagnostic type

```ts
type Diagnostic = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  source?: "frontmatter" | "theme" | "template" | "markdown" | "renderer";
  file?: string;
  range?: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
  };
};
```

### 11.2 `0.1.0` diagnostic codes

```txt
UNKNOWN_THEME
INVALID_FRONTMATTER
INVALID_THEME_MANIFEST
MISSING_TEMPLATE
TEMPLATE_RENDER_ERROR
UNSUPPORTED_OUTPUT_MODE
UNSUPPORTED_LINE_BREAK_MODE
RAW_HTML_DISABLED
```

### 11.3 表示先

`0.1.0` では以下に表示する。

```txt
Theme Manager View
Preview Panel の diagnostics area
```

`0.4.0` 以降では VS Code Problems にも表示する。`template-render-error` の `file` は、
Rust core が theme manifest に書かれた template path（theme directory からの相対 path）を設定し、
extension が解決済みの theme file と照合する。一致しない場合は Markdown document に表示する。
`range` は1始まり、終端を含まない、UTF-16 単位の列である。

### 11.4 Theme 全体の検証

`Validate Current Theme` は、document が使わない template も検証する。

- Rust core の `validate_theme` が、すべての template のすべての error と、未知の template key（`unknown-template-key`）を返す。CLI からも使える。
- 各 template key で使える値の一覧は `theme_validation.rs` に置く。renderer は debug build で、実際に渡す値が一覧と一致することを確認する。
- `theme.json` の field と参照先の file は、extension の `ThemeResolver` が検証する。問題があっても途中で止めず、読めた範囲の template を core に渡す。
- 同じ id の theme が複数ある場合は、最初に見つかった `theme.json` を検証する。壊れていても次の theme に切り替えない。

---

## 12. Performance 設計

### 12.1 Debounce

Markdown 入力時は debounce して変換する。

```txt
Default debounce:
  300ms
```

### 12.2 Template cache

`0.1.0` では、theme file 保存時に theme package を再読み込みする。

将来、以下を検討する。

```txt
compiled template cache
theme manifest cache
codeblock hash cache
section-level incremental render
```

### 12.3 WASM call

`0.1.0` では JSON 入出力でよい。

将来、大きな文書で問題が出たら以下を検討する。

```txt
Web Worker
binary serialization
incremental transform
```

---

## 13. Testing 設計

テストの配置と追加方針は `docs/testing.md` に従う。

### 13.1 Rust core tests

```txt
frontmatter parse test
paragraph line break mode test
theme manifest parse test
transform snapshot test
missing template diagnostic test
unknown theme diagnostic test
template render error test
```

Snapshot test 例。

```txt
examples/basic/sample.md
  -> transform
  -> examples/basic/expected.html と比較
```

### 13.2 VS Code extension tests

```txt
command registration test
frontmatter update test
theme resolver test
workspace theme resolver test
copy generated HTML test
```

### 13.3 Manual QA

`0.1.0` リリース前に確認する。

```txt
Markdown を編集すると preview が更新される
h2.hinagata を保存すると preview が更新される
styles.css を保存すると preview が更新される
frontmatter の theme を変えると theme が切り替わる
Unknown theme で warning が出る
Copy Generated HTML が正しい HTML をコピーする
```

---

## 14. 実装順序

`0.1.0` は以下の順で実装する。

```txt
1. monorepo skeleton
2. default theme
3. example Markdown
4. VS Code extension skeleton
5. Preview Webview Panel
6. Theme Manager Webview View
7. Rust core crate
8. frontmatter parser
9. theme model
10. Template Interpolation render
11. Markdown renderer: h1 / h2 / h3 / p / codeblock
12. Markdown renderer: blockquote / ul / ol / li
13. WASM bridge
14. TransformService と WASM 接続
15. bundled default theme resolver
16. workspace theme resolver
17. preview update on Markdown change
18. preview update on theme file save
19. Copy Generated HTML
20. Select Theme command
21. basic diagnostics
22. README / docs
23. package 0.1.0
```

---

## 15. `0.1.0` 受け入れ条件

`0.1.0` は以下を満たしたらリリース可能とする。

- VS Code で Markdown ファイルを開ける。
- `hinagata.theme` を frontmatter から読める。
- frontmatter がない場合に default theme を使える。
- workspace theme を `.md-hinagata/themes/{themeId}` から読み込める。
- bundled default theme を読み込める。
- `h1`、`h2`、`h3`、`p`、`codeblock` を template で変換できる。
- `blockquote`、`ul`、`ol`、`li` を template で変換できる。
- 左パネルに現在 theme と template 一覧が表示される。
- 左パネルから template を VS Code 標準エディタで開ける。
- 右 Preview Panel に変換結果が表示される。
- Markdown 編集で Preview が更新される。
- template 保存で Preview が更新される。
- styles.css 保存で Preview が更新される。
- Copy Generated HTML が動く。
- Unknown theme で warning が出る。
- Missing template で warning が出る。
- README の手順通りに動作確認できる。

---

## 16. 将来の拡張ポイント

版ごとの計画は `README.ja.md` の「ロードマップ」を参照する。
まだ Issue 化していない項目は `docs/tasks.ja.md` にまとめる。

---

## 17. 未決事項

`0.1.0` 実装中に決める。

- Rust Markdown parser を `comrak` にするか、別の parser にするか。
- `inner_html` の sanitize 境界をどこに置くか。
- raw HTML を完全無効化するか、escape して表示するか。
- workspace theme を untrusted workspace で完全禁止するか、警告付きで bundled fallback にするか。
- `output: full` を 0.2.0 で入れるか、それ以降にするか。
- theme package 拡張子を `.md-hinagata-theme` にするか、別名にするか。

---

## 18. 設計の要約

md-hinagata 0.1.0 の設計は、以下に集約される。

```txt
VS Code 標準エディタで Markdown を書く
  -> frontmatter の hinagata.theme で theme を決める
  -> ThemeResolver が theme package を読む
  -> Rust/WASM core が Markdown を HTML fragment に変換する
  -> PreviewPanel が HTML と CSS を表示する
  -> ThemeManagerView が theme / template / diagnostics を表示する
  -> Copy Generated HTML で最終 HTML を使えるようにする
```

最初に作るべきものは、多機能な Markdown エディタではない。

**Markdown を theme template で HTML 化する体験が VS Code 上で成立すること**が、`0.1.0` の最重要ゴールである。
