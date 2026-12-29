# md-hinagata 要件定義

> Initial target: `0.1.0` MVP

md-hinagata は、VS Code 上で Markdown を編集し、frontmatter で指定したテーマテンプレートを使って、構造を制御した HTML fragment を生成するための開発環境である。

md-hinagata は、通常の Markdown プレビュー拡張ではない。主役は「見た目のプレビュー」ではなく、**最終的に生成される HTML 構造をテーマテンプレートで制御できること**である。

```txt
Markdown + frontmatter + theme templates
  -> Rust/WASM transform core
  -> structured HTML fragment
  -> preview / copy / export
```

---

## 1. プロダクト概要

### 1.1 プロダクト名

```txt
Product name: md-hinagata
Repository / package name: md-hinagata
Frontmatter namespace: hinagata
Workspace config directory: .md-hinagata
```

### 1.2 プロダクトの一文説明

md-hinagata は、Markdown をテーマテンプレートという「型紙」に通して、CMS、デザインシステム、社内 Wiki、ナレッジベースなどに投入しやすい HTML へ変換する VS Code 拡張である。

### 1.3 基本コンセプト

```txt
Markdown を書く
  -> frontmatter でテーマを選ぶ
  -> 左パネルでテーマ構成を確認する
  -> テンプレートを VS Code 標準エディタで編集する
  -> 右パネルでテーマ適用後のプレビューを見る
  -> 生成 HTML をコピーまたは出力する
```

### 1.4 主要な価値

- Markdown の書きやすさを保つ。
- VS Code 標準エディタの編集体験を利用する。
- テーマごとに HTML 構造を変えられる。
- 文書ごとに frontmatter でテーマを指定できる。
- 生成 HTML を確認し、コピーできる。
- Rust 製変換コアを使い、VS Code 拡張、将来の CLI、将来の CI 検証で同じ変換ロジックを使える。

---

## 2. 想定ユーザーと用途

### 2.1 想定ユーザー

- Markdown で記事やドキュメントを書く開発者。
- CMS や社内システムに HTML fragment を投入する編集者。
- 社内デザインシステムに沿った HTML を生成したいフロントエンドエンジニア。
- ナレッジベース、ヘルプセンター、社内 Wiki のコンテンツを Markdown で管理したいチーム。
- AI 生成 Markdown を承認済み HTML 構造へ整形したいチーム。

### 2.2 CMS 以外の用途

md-hinagata は CMS 専用ではない。以下の用途にも使える。

- デザインシステム準拠 HTML の生成。
- 社内 Wiki やナレッジベース向け HTML の生成。
- ヘルプセンター記事の HTML fragment 生成。
- リリースノート、製品告知、社内告知の定型 HTML 化。
- 教材、研修コンテンツ、オンボーディング資料の構造化。
- メールマガジン HTML の前処理。
- 静的サイトジェネレータに投入する前の HTML fragment 生成。
- AI 生成 Markdown の出力標準化。

---

## 3. 開発方針

### 3.1 バージョン方針

md-hinagata は `0.x.x` 系として開発する。

```txt
0.1.0
  最小 MVP。思想が体験できる縦切り版。

0.1.x
  バグ修正、小改善、MVP 安定化。

0.2.0 以降
  機能を minor version ごとに拡張。計画は README.ja.md の「ロードマップ」を参照。

1.0.0
  theme schema、frontmatter schema、template variables、CLI interface を安定化した正式版。
```

### 3.2 `0.x.x` における破壊的変更

`0.x.x` では破壊的変更を許容する。ただし、変更は minor version で行う。

```txt
patch version
  バグ修正のみ。
  theme schema / frontmatter schema の破壊的変更はしない。

minor version
  新機能追加。
  theme schema / frontmatter schema / template variables の変更を許容する。
  ただし可能な限り migration warning を出す。
```

### 3.3 ライセンス方針

md-hinagata は、コード、同梱テーマ、ユーザー作成テーマ、examples、生成 HTML でライセンスの扱いを分ける。

| 対象 | ライセンス方針 |
|---|---|
| Code | `MIT OR Apache-2.0` |
| Bundled themes | `MIT OR Apache-2.0` |
| User themes | Author-defined |
| Examples | まずは `MIT OR Apache-2.0`。将来 `CC0-1.0` も検討する。 |
| Generated HTML | tool license は生成 HTML の所有権を主張しない。 |

詳細な適用範囲は `docs/licensing.md` に記載する。`docs/licensing.md` は
`LICENSE-MIT` / `LICENSE-APACHE` の条件を変更せず、repository 内の対象ごとの
適用範囲を説明する補助文書とする。

---

## 4. `0.1.0` MVP スコープ

### 4.1 `0.1.0` の目的

`0.1.0` は完成版ではなく、md-hinagata の核となる体験を証明するための MVP である。

`0.1.0` の成功条件は以下である。

```txt
VS Code で Markdown を開く
frontmatter で theme を指定する
左パネルに現在 theme と template 一覧が表示される
右パネルに theme 適用後の preview が表示される
Markdown 変更で preview が更新される
テンプレート保存で preview が更新される
生成 HTML をコピーできる
```

### 4.2 `0.1.0` に含める機能

#### VS Code 拡張

- VS Code extension として起動できる。
- Markdown ファイルを VS Code 標準エディタで編集できる。
- `Open Preview` コマンドで右側に Themed Preview を開ける。
- 左サイドバーに Theme Manager を表示できる。
- `Copy Generated HTML` コマンドで生成 HTML をコピーできる。
- `Select Theme` コマンドで現在の Markdown の frontmatter を更新できる。

#### Frontmatter

- `hinagata.theme` を読み取れる。
- `hinagata.output` を読み取れる。
- frontmatter がない場合は default theme を使う。
- theme が見つからない場合は default theme に fallback し、warning を出す。

#### Theme

- 組み込み `default` theme を持つ。
- workspace theme を `.md-hinagata/themes/{themeId}` から読み込める。
- theme は `theme.json`、`styles.css`、`templates/*.hinagata` で構成する。
- テンプレートは `.hinagata` を正式な拡張子とし、md-hinagata の Template Interpolation を使う。
- `.hbs` を参照する既存 theme も、互換入力として警告なしで読み込める。

#### Transform Core

- Rust 製変換コアを使う。
- VS Code 拡張から WASM 経由で呼び出す。
- Markdown、theme package、options を受け取り、HTML、CSS、diagnostics を返す。
- VS Code の API やファイルシステムには依存しない。

#### Preview

- Webview でテーマ適用後の HTML を表示する。
- Markdown 編集時に debounce して再変換する。
- 使用中 theme の `theme.json`、`styles.css`、`templates/*.hinagata` 保存時に再変換する。

#### Diagnostics

- Unknown theme。
- Missing template。
- Invalid frontmatter。
- Invalid theme manifest。
- Template render error。

### 4.3 `0.1.0` で対応する Markdown 要素

`0.1.0` では以下を対象にする。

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

`0.3.0` で `h4`、`h5`、`h6`、`hr` と、inline 要素の `a`、`img`、`strong`、`em`、`code` を追加する。これらの template は任意で、theme に
ない場合は built-in HTML で出力し、`missing-template` は出さない。

最小実装では `h1`、`h2`、`p`、`codeblock` を先に実装し、その後 `blockquote`、`ul`、`ol`、`li` を追加する。

### 4.4 `0.1.0` で対応しないもの

以下は `0.1.0` では対象外とする。

- WYSIWYG 編集。
- CMS への直接投稿。
- サイト全体の生成。
- CLI。
- Tauri app。
- Web app。
- theme package import/export。
- `.hinagata-theme` または `.md-hinagata-theme` の配布形式。
- table 対応。
- image / link のテンプレート対応。
- 高度な syntax highlight。
- preview 要素クリックから template を開く機能。
- 左パネル内の本格コードエディタ。
- AI 補助機能。

---

## 5. Frontmatter 要件

### 5.1 基本形式

Markdown ファイルは frontmatter で使用 theme を指定する。

```md
---
hinagata:
  theme: default
  output: fragment
---

# Title

Body text.
```

### 5.2 `0.1.0` の frontmatter schema

| Key | Type | Default | Required | Description |
|---|---|---:|---:|---|
| `hinagata.theme` | string | `default` | no | 使用する theme ID。 |
| `hinagata.output` | string | `fragment` | no | 出力形式。`0.1.0` では実質 `fragment` のみ。 |
| `hinagata.cssMode` | string | `style-tag` | no | CSS output mode。`0.2.0` では `none`、`separate`、`style-tag`、`inline` を扱う。 |
| `hinagata.lineBreakMode` | string | `markdown` | no | 段落内の通常改行を `markdown`、`br`、`wbr` のどの形式で生成 HTML に表すか。 |
| `hinagata.diagrams` | string | `source` | no | mermaid diagram block を `source`（ソース表示）と `image`（VS Code 拡張が画像を描画し、文書の隣に書き出す）のどちらで生成 HTML に表すか。 |

frontmatter YAML の中身に対するドラフト schema は `schemas/frontmatter.schema.json` で管理する。Markdown 本文や `---` delimiter は schema の対象外とする。

VS Code 拡張は Markdown 先頭の frontmatter 内だけで `hinagata` key と対応値の補完を提供する。`hinagata.theme` の値候補は `Select Theme` と同じ選択可能 theme の集合を使い、trusted workspace では workspace theme を含め、untrusted workspace では bundled theme のみにする。

`hinagata.cssMode` は document frontmatter を source of truth とする。`0.2.0` では VS Code setting や command argument による一時的な上書きは行わない。
未対応または不正な `hinagata.cssMode` は warning diagnostic を返し、`style-tag` として扱う。

`hinagata.lineBreakMode` も document frontmatter を source of truth とする。
未対応または不正な値は warning diagnostic を返し、`markdown` として扱う。

`hinagata.diagrams` も document frontmatter を source of truth とする。
未対応または不正な値は `unsupported-diagram-mode` warning を返し、`source` として扱う。
`source` では Rust core は `diagrams` を返さず、`diagramImages` を無視するため、生成 HTML は従来と同じになる。
workspace へ画像ファイルを書き出すのは `image` を指定した文書だけとする。

```txt
markdown
  段落内の通常改行は HTML source newline として保持する。
  行末の半角 space 2 個または backslash による Markdown hard break は <br /> にする。

br
  段落内の通常改行も <br /> にする。
  Markdown hard break も <br /> のままにする。

wbr
  段落内の通常改行を、空白を追加しない <wbr /> にする。
  Markdown hard break は <br /> のままにする。
```

改行モードは paragraph AST の `SoftBreak` に適用し、theme class 名、CSS
`white-space`、Generated HTML の整形用改行には依存させない。tight list item、
table cell、code block など paragraph 以外の内部改行は対象外とする。

### 5.3 テーマ解決の優先順位

`0.1.0` では以下の順に解決する。

```txt
1. Markdown frontmatter の hinagata.theme
2. VS Code / workspace default theme
3. bundled default theme
```

theme ID の探索順は以下とする。

```txt
1. workspace/.md-hinagata/themes/{themeId}
2. bundled themes/{themeId}
```

`0.2.0` 以降で user theme paths を追加する。

### 5.4 Frontmatter 更新

`Select Theme` コマンドは、現在開いている Markdown の frontmatter を更新する。

frontmatter がない場合は、ファイル先頭に追加する。

```md
---
hinagata:
  theme: company-blog
  output: fragment
---

# Title
```

既存 frontmatter がある場合は、既存メタデータを保持したまま `hinagata.theme` を追加または更新する。

YAML が壊れている場合は、自動更新しない。warning を表示し、手動修正を促す。

---

## 6. Theme 要件

### 6.1 Theme の基本構造

開発中の theme はディレクトリ形式で管理する。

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

### 6.2 Theme manifest

`theme.json` は theme のメタデータと template mapping を定義する。

```json
{
  "schemaVersion": "0.1",
  "id": "company-blog",
  "name": "Company Blog",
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

### 6.3 `0.1.0` の theme manifest schema

| Field | Type | Required | Description |
|---|---|---:|---|
| `$schema` | string | no | JSON Schema URL。VS Code では `0.4.0` 以降、拡張が schema を自動で適用するため不要。 |
| `schemaVersion` | string | no | Theme schema version。`0.1` を想定。 |
| `id` | string | yes | Theme ID。directory name と一致する必要がある。 |
| `name` | string | yes | 表示名。 |
| `version` | string | yes | Theme version。 |
| `entryCss` | string | no | 生成 HTML と Preview に適用する CSS path。`0.1.0` では `<style>` tag として生成 HTML に含める。省略した theme は CSS を持たず（`0.4.0` 以降）、`style-tag` では document root も付けない。 |
| `templates` | object | yes | Markdown 要素と template path の対応。 |

### 6.4 Template file

テンプレートには `.hinagata` を使う。`theme.json` が `.hbs` ファイルを参照する
既存 theme も互換入力として読み込み、非推奨警告は出さない。`.hbs` への対応は
full Handlebars 構文のサポートを意味しない。
対応する構文は md-hinagata の Template Interpolation に限定する。
詳細な構文と parser rules は `docs/template-interpolation.md` に記載する。

例: `templates/h2.hinagata`

```html
<h2 id="{{id}}" class="article-heading article-heading--level2">
  {{{inner_html}}}
</h2>
```

例: `templates/codeblock.hinagata`

```html
<pre class="code-block"><code class="language-{{lang}}">{{code}}</code></pre>
```

### 6.5 Template variable rules

`0.1.0` では以下の基本ルールを採用する。

```txt
{{text}}
  HTML escaped plain text.

{{{inner_html}}}
  Markdown children から生成された HTML。

\{{name}}
  literal `{{name}}` text.

{{raw}}
  HTML escaped raw text。

{{code}}
  HTML escaped code text。

{{lang}}
  codeblock の言語名。

{{id}}
  heading などの HTML id。

{{level}}
  heading level。
```

安全上の理由により、HTML として挿入できる変数は限定する。すべての値を `{{{ }}}` で出力する設計にはしない。
`{{{inner_html}}}` のような許可済み raw template value だけを HTML として挿入できる。
codeblock の `raw` は compatibility のため `{{raw}}` による escaped insertion として残すが、新しい template 例では `{{code}}` を推奨する。`{{{raw}}}` は許可しない。
`\{{` と `\{{{` は interpolation を開始せず、literal の `{{` と `{{{` として出力する。通常テキスト中の closing delimiter は、interpolation が開いていない限り特別扱いしない。
delimiter 内の空白は許可するため、`{{ text }}` と `{{{ inner_html }}}` は `{{text}}` と `{{{inner_html}}}` と同じ意味として扱う。
template value name は `[A-Za-z_][A-Za-z0-9_]*` の単純な identifier に限定する。
helper、partial、`{{#if}}`、`{{#each}}` などの非対応構文、未知の変数、許可されていない `{{{ }}}` は `template-render-error` として扱い、対象要素は built-in fallback renderer で変換する。
template 内の interpolation token が 1 つでも invalid な場合、その token だけを空文字や escaped text に置き換えるのではなく、対象要素全体を built-in fallback renderer で変換する。
`template-render-error` の diagnostic message には template key、短い理由、該当する value name または構文種別を含める。template 全文や Markdown 本文は含めない。

### 6.6 Template fallback

`0.1.0` では、template が存在しない場合は以下の挙動を取る。

```txt
1. warning を出す。
2. built-in fallback renderer で最低限の HTML を生成する。
```

例:

```txt
Missing template "blockquote" in theme "company-blog". Using fallback renderer.
```

---

## 7. VS Code 拡張要件

### 7.1 拡張の基本構成

```txt
VS Code standard Markdown editor
  +
Theme Manager sidebar
  +
Themed Preview webview panel
  +
Rust/WASM transform core
```

Markdown 本文の編集は VS Code 標準エディタに任せる。独自 Markdown エディタは作らない。

### 7.2 コマンド要件

`0.1.0` では以下のコマンドを提供する。

| Command title | Description |
|---|---|
| `md-hinagata: Open Preview` | 現在の Markdown の Themed Preview を開く。 |
| `md-hinagata: Copy Generated HTML` | 現在の生成 HTML fragment をコピーする。 |
| `md-hinagata: Open Generated HTML` | 現在の生成 HTML fragment を読み取り専用の editor に表示する。 |
| `md-hinagata: Export Diagram Images` | `hinagata.diagrams: image` の文書の図をすべて画像に書き出し、使われなくなった画像を削除する。 |
| `md-hinagata: Export Full HTML` | 現在の Markdown を完全な HTML page として保存する。 |
| `md-hinagata: Select Theme` | 現在の Markdown の `hinagata.theme` を更新する。 |
| `md-hinagata: Validate Current Theme` | 現在の Markdown が使う theme 全体を検証する。 |
| `md-hinagata: Create Theme from Default` | bundled default theme を複製し、workspace theme を作成する。 |
| `md-hinagata: Create Missing Template` | workspace theme にない template を bundled default theme から複製する。 |

`Open Current Theme` は `0.2.0` 以降の Theme Manager 強化で扱う。

`Validate Current Theme` は `0.4.0` で追加する。保存済みの file を対象に、command の実行時だけ検証する。template がない要素は built-in HTML を使うため、問題として扱わない。CSS の内容は検証しない。

`Create Missing Template` は `0.4.0` で追加する。既存の file は上書きせず、`theme.json` は書式を保って項目だけを追加する。CSS は複製しない。Preview が使えない theme は変更しない。失敗したときは、作成した file を削除し、`theme.json` を元に戻す。

`0.2.0` の初期 CSS output modes 対応では、`Copy Generated HTML` だけを提供する。`Copy HTML with Style Tag` や `Copy HTML with Inlined CSS` のような一時出力 command は追加しない。

### 7.3 Theme Manager sidebar

左パネルは Theme Manager / Inspector として使う。

`0.1.0` で表示する内容:

```txt
Current Document
  Theme: default
  Output: fragment
  CSS: style-tag
  Line Breaks: markdown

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

Diagnostics
  Unknown theme
  Missing template
  Invalid frontmatter
  Template render error

Actions
  Open Preview
  Copy Generated HTML
  Select Theme
  Create Theme from Default
```

Template item をクリックした場合、左パネル内で編集するのではなく、VS Code 標準エディタで該当 `.hinagata` ファイルを開く。

### 7.4 Preview panel

右側の Preview は Webview Panel として表示する。

Preview は以下の場合に更新される。

- Markdown document が変更されたとき。
- Markdown document が保存されたとき。
- 使用中 theme の `theme.json` が保存されたとき。
- 使用中 theme の `styles.css` が保存されたとき。
- 使用中 theme の `templates/*.hinagata` が保存されたとき。
- frontmatter の theme が変更されたとき。

### 7.5 Generated HTML

`0.1.0` では生成 HTML の表示パネルは任意とする。ただし、copy command は必須とする。

`0.1.0` の `output: fragment` は、CSS を含めた自己完結 HTML fragment を指す。解決済み theme が CSS を持つ場合、`TransformResponse.html` は `<style>` tag、document root、rendered Markdown HTML を含む。

Preview は `TransformResponse.html` をそのまま表示する。Preview 専用に `TransformResponse.css` を別注入してはならない。`Copy Generated HTML` も同じ `TransformResponse.html` を clipboard にコピーする。
Preview Webview は、active generated HTML に含まれる `<style>` tag と `style` 属性を反映できる CSP にする。
VS Code 設定 `md-hinagata.previewBackground` は、theme が色を指定しない領域の Preview 背景色だけを変える。theme CSS の `body` 背景指定を優先し(`html` / `:root` の背景指定は対象外)、`TransformResponse.html` は変えない。CSS color ではない値は無視する。

`0.2.0` の CSS output modes でもこの契約を維持する。`cssMode: inline` は Copy command 専用の後処理ではなく、Preview と Copy が共有する generated HTML の出力形式として扱う。
`cssMode: separate` では `TransformResponse.html` に document root を含めるが `<style>` tag は含めず、CSS は `TransformResponse.css` に残す。
`cssMode: none` では `TransformResponse.html` に document root を含めるが CSS は含めず、`TransformResponse.css` も返さない。
`cssMode: inline` では CSS を `style` 属性へ展開した `TransformResponse.html` を返し、`TransformResponse.css` は返さない。
`cssMode: inline` で inline 化できない CSS rule や selector は silent drop せず warning diagnostic を返す。変換全体は失敗させず、inline 化できる declaration だけを適用する。
`0.2.0` の inline 対応範囲は、type selector、class selector、id selector、compound selector、descendant selector、複数 selector group、既存 `style` 属性との merge に限定する。pseudo selector、attribute selector、child/sibling combinator、`@media`、`@supports`、`@keyframes`、external import、CSS variable 解決は warning 対象とする。`margin`、`padding`、`border` などの shorthand declaration は展開・正規化せず、そのまま `style` 属性へ保持する。CSS comments は diagnostic なしで無視する。
inline declaration の衝突は specificity、同一 specificity の後勝ち、既存 `style` 属性優先、`!important` 優先で解決する。既存 `style` 属性の `!important` は theme CSS で上書きしない。

`0.3.0` で `Export Full HTML` command を追加する。Preview と Copy の出力は fragment のまま変えない。
完全な HTML page は Rust core が組み立て、extension は保存先の確認と書き込みだけを行う。page は 1 file で完結させるため、`cssMode: separate` の CSS も `<head>` に入れる。
document template は必須にしない。untrusted workspace では書き出さない。

`0.4.0` で `Open Generated HTML` command を追加する。`Copy Generated HTML` と同じ HTML を、Markdown editor の横の読み取り専用 editor に表示する。
現在の Markdown と theme の変更に追従し、focus は移さない。untrusted workspace でも使える。

---

## 8. Rust/WASM 変換コア要件

### 8.1 Rust core の責務

Rust core は以下を担当する。

- frontmatter の parse。
- Markdown 本文の parse。
- Theme manifest と template の受け取り。
- Markdown 要素ごとの template 適用。
- HTML fragment の生成。
- CSS output mode の適用。
- paragraph line break mode の適用。
- diagnostics の生成。

Rust core は以下を担当しない。

- VS Code API の呼び出し。
- workspace file system の探索。
- Webview の更新。
- frontmatter のファイル上の書き換え。

### 8.2 WASM API

`0.1.0` では JSON 入出力でよい。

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

type ThemePackage = {
  id: string;
  name: string;
  version: string;
  css?: string;
  templates: Record<string, string>;
};

type TransformOptions = {
  sanitize?: boolean;
  allowRawHtml?: boolean;
};

type ParsedFrontmatter = {
  theme?: string;
  output?: string;
  cssMode?: string;
  lineBreakMode?: string;
  diagrams?: string;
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

type Diagnostic = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
};
```

### 8.3 Parser / Template engine

`0.1.0` の想定:

```txt
Markdown parser: comrak
Template engine: md-hinagata Template Interpolation renderer
WASM bridge: wasm-bindgen
```

### 8.4 Performance

`0.1.0` の目標:

- 通常の Markdown document では編集から preview 更新までの体感遅延を小さくする。
- Preview 更新は debounce する。
- Theme template は毎回 parse しない方向を将来的に検討する。ただし `0.1.0` では実装優先でよい。
- 巨大文書の差分変換は `0.1.0` の対象外。

---

## 9. Security 要件

md-hinagata は Markdown、HTML、CSS、template を扱うため、セキュリティを明示的に設計する。

### 9.1 `0.1.0` の最低要件

- raw HTML は default off。
- Preview Webview に CSP を設定する。
- Preview Webview では generated HTML の `<style>` tag と `style` 属性を反映する。
- Webview の `enableScripts` は必要最小限にする。Preview で有効にするのは、`hinagata.diagrams: image` の文書に未描画の図がある間だけとし、nonce 付きの同梱 script 1つだけを実行する。
- 図の画像は、`hinagata.diagrams: image` を指定した文書について、trusted workspace でのみ書き出す。
- `localResourceRoots` を必要な resource directory に制限する。
- Workspace theme は trusted workspace のみで有効にする。
- Untrusted workspace では bundled theme のみを使用する。

### 9.2 Untrusted workspace での挙動

```txt
Allowed:
  bundled default theme
  preview
  copy generated HTML

Disabled:
  workspace theme loading
  custom template loading
  theme import
  raw HTML
  diagram image export
  full HTML export
```

### 9.3 Future security enhancements

`0.2.0` 以降で以下を検討する。

- sanitize policy の theme ごとの設定。
- CSS URL や外部 resource の warning。
- Theme package import 時の zip slip 対策。
- Template variable の unsafe usage warning。

---

## 10. Directory structure 要件

### 10.1 Repository structure

`0.1.0` では以下の構成を基本とする。

```txt
md-hinagata/
  package.json
  pnpm-workspace.yaml
  Cargo.toml
  README.md
  README.ja.md
  LICENSE

  apps/
    vscode-extension/
      package.json
      tsconfig.json
      esbuild.config.ts
      src/
        extension.ts
        commands/
        panels/
        views/
        services/
        frontmatter/
        utils/
      media/
        preview/
        theme-editor/
      resources/

  crates/
    md-hinagata-core/
      Cargo.toml
      src/
        lib.rs
        transform.rs
        frontmatter.rs
        theme.rs
        template.rs
        renderer.rs
        diagnostics.rs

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
    architecture.ja.md
    theme-format.ja.md
    frontmatter.ja.md
    security.ja.md
```

### 10.2 Workspace theme structure

```txt
project/
  docs/
    article.md

  .md-hinagata/
    themes/
      company-blog/
        theme.json
        styles.css
        templates/
          h1.hinagata
          h2.hinagata
          p.hinagata
          codeblock.hinagata
```

---

## 11. Diagnostics 要件

### 11.1 Diagnostic codes

`0.1.0` では以下を候補とする。

| Code | Severity | Description |
|---|---|---|
| `unknown-theme` | warning | 指定 theme が見つからない。 |
| `invalid-frontmatter` | error | frontmatter が parse できない。 |
| `unsupported-output` | warning | output mode が未対応。 |
| `invalid-theme-json` | error | `theme.json` が不正。 |
| `missing-template` | warning | 必要な template がない。 |
| `template-render-error` | error | template の render に失敗。 |
| `raw-html-disabled` | warning | raw HTML が無効化されている。 |
| `unsupported-line-break-mode` | warning | lineBreakMode が未対応のため `markdown` に fallback した。 |
| `unsupported-diagram-mode` | warning | `hinagata.diagrams` が未対応のため `source` に fallback した。 |
| `invalid-diagram-image` | warning | `diagramImages` の `src` が空か安全でない scheme のため、図のソース表示に fallback した。 |
| `mermaid-render-failed` | warning | 図を描画できないため、ソース表示に fallback した（extension）。 |
| `mermaid-image-write-failed` | warning | 図の画像を書き込めないため、ソース表示に fallback した（extension）。 |
| `mermaid-not-rendered` | info | まだ画像がない図の数（extension）。 |
| `mermaid-images-unavailable` | info | untrusted workspace または未保存の文書のため、画像を使えない（extension）。 |

### 11.2 表示場所

`0.1.0` では以下に表示する。

- Theme Manager sidebar。
- Preview panel 内の warning area。

`0.4.0` 以降では VS Code Problems にも、現在の Markdown document の diagnostics を表示する。

- template の render error は template file の該当位置に表示する。
- `theme.json` と、そこから参照される file の問題は `theme.json` に表示する。
- その他は Markdown document に表示する。
- 問題が解消したとき、document が閉じられたとき、別の document に切り替わったときに消す。

`Validate Current Theme` の結果も同じ場所に表示する。

- theme file を保存したとき、その file と `theme.json` の結果を消す。`theme.json` を保存したときは、すべての結果を消す。
- 別の document に切り替わったときに消す。document を閉じただけでは消さない。

---

## 12. Acceptance criteria for `0.1.0`

`0.1.0` は以下を満たしたら release 可能とする。

- [ ] VS Code で extension が起動する。
- [ ] Markdown ファイルで `md-hinagata: Open Preview` が実行できる。
- [ ] frontmatter の `hinagata.theme` を読み取れる。
- [ ] frontmatter がない場合、default theme で preview できる。
- [ ] bundled default theme で HTML fragment を生成できる。
- [ ] workspace theme を `.md-hinagata/themes/{themeId}` から読み込める。
- [ ] `h1`、`h2`、`h3`、`p`、`codeblock` を template で変換できる。
- [ ] `blockquote`、`ul`、`ol`、`li` を template または fallback で変換できる。
- [ ] 左 Theme Manager に current theme が表示される。
- [ ] 左 Theme Manager に template 一覧が表示される。
- [ ] template item をクリックすると VS Code 標準エディタで `.hinagata` が開く。
- [ ] Markdown 編集時に preview が更新される。
- [ ] template 保存時に preview が更新される。
- [ ] `Copy Generated HTML` が HTML fragment を clipboard にコピーする。
- [ ] Unknown theme の warning が出る。
- [ ] Missing template の warning が出る。
- [ ] README の手順で basic example が動く。

---

## 13. Future roadmap

版ごとの計画は `README.ja.md` の「ロードマップ」を参照する。
まだ Issue 化していない項目は `docs/tasks.ja.md` にまとめる。

---

## 14. Open questions

以下は `0.1.0` 実装中または `0.2.0` までに決める。

- `theme.json` の `schemaVersion` を必須にするか。
- Theme package の拡張子を `.hinagata-theme` と `.md-hinagata-theme` のどちらにするか。
- Template variable naming を snake_case に統一するか、camelCase を許容するか。
- `inner_html` を使う template に対する safety warning をどう設計するか。
- `output: fragment` 以外の output mode をいつ追加するか。
- syntax highlight を Rust core 側で行うか、Preview 側で行うか。

---

## 15. Non-goals

md-hinagata は以下を目指さない。

- 高機能 Markdown プレビュー拡張になること。
- Typora や Obsidian のような Markdown エディタになること。
- Hugo、Astro、Docusaurus、MkDocs のような静的サイトジェネレータになること。
- Pandoc のような万能文書変換ツールになること。
- CMS のコンテンツ管理画面になること。
- WYSIWYG エディタになること。

md-hinagata の中心は、あくまで以下である。

```txt
Markdown block -> theme template -> controlled HTML fragment
```
