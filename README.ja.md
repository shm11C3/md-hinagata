# md-hinagata

[English](README.md) | [日本語](README.ja.md)

<div align="center">
  <img src="assets/logo/hinagata-logo.svg" alt="md-hinagata logo" width="200" />
</div>

<div align="center">

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version/Shm11C3.md-hinagata-vscode-extension.svg?label=VS%20Code%20Marketplace&logo=visualstudiocode)](https://marketplace.visualstudio.com/items?itemName=Shm11C3.md-hinagata-vscode-extension)

</div>

hinagata (md-hinagata) は高い自由度でテーマ変更が可能なMarkdown to HTML変換VSCode拡張です。

md-hinagataは、VS Code拡張機能とRust製の変換エンジンを組み合わせ、Markdownをテーマ制御されたHTMLへと変換します。「Markdownでコンテンツを書き、テーマを選び編集し、結果をプレビュー・生成されたHTMLをコピーする」といったワークフローを好むユーザー向けに設計されています。

https://github.com/user-attachments/assets/1ecaf17f-6629-4ef9-b44e-d71d5adefbf1

md-hinagataは単なるMarkdownビュワーではありません。その核心となる目的は、最終的なHTML構造を自在に制御することにあります。

```txt
Markdown + フロントマター + テーマテンプレート
  -> Rust変換コア
  -> 構造化されたHTMLフラグメント
  -> プレビュー / コピー / エクスポート
```

## ステータス

md-hinagataは現在、`0.x.x` 系として開発中です。

現在のVS Code拡張機能は `0.3.x` 系です。次のマイナーリリースは `0.4.0` です。

実装済みの中心的な流れは以下です。

```txt
Markdownを記述
  -> フロントマターでテーマを選択
  -> 左サイドバーでテーマを検査
  -> VS Codeでテンプレートを編集
  -> テーマ適用済みのHTMLをプレビュー
  -> 生成されたHTMLをコピー
```

`0.x.x` の期間中は、テーマのスキーマ、フロントマターのスキーマ、テンプレート変数、およびRust APIに変更が加わる可能性があります。

## なぜ md-hinagata なのか？

ほとんどのMarkdownツールは、以下のいずれかの目標に焦点を当てています。

- Markdownをプレビューとしてレンダリングする。
- 静的サイト全体を生成する。
- CMSのコンテンツを管理する。
- Markdownを多くの出力形式に変換する。

md-hinagataは、より絞り込まれた課題に焦点を当てています。

> Markdownのブロックを、予測可能でテーマ制御されたHTMLコンポーネントに変換する。

例えば、次のようなMarkdownがあるとします。

```md
## Notice

This action cannot be undone.
```

選択されたテーマによって、以下のようなHTMLに変換されます。

```html
<h2 id="notice" class="article-heading article-heading--level2">Notice</h2>
<p class="article-body">This action cannot be undone.</p>
```

ここで言う「テーマ」とはCSSだけを指すのではありません。テンプレート、スタイル、メタデータ、そして出力ルールのパッケージを指します。

### 生成HTMLとCSS出力モード

`hinagata.output: fragment` はHTMLフラグメントを生成します。デフォルトでは、解決されたテーマが `entryCss` を持つ場合、生成HTMLには `<style>` タグとしてそのCSSが含まれ、その後にテーマ適用済みのdocument rootとMarkdown本文の変換結果が続きます。

Preview webviewは、`md-hinagata: Copy Generated HTML` がコピーする生成HTMLと同じHTMLを表示します。Preview専用の別経路でテーマCSSを適用することはしません。`md-hinagata.previewBackground` 設定で変わるのはその背後の背景色だけで、テーマCSSに `body` の背景指定があればそちらを優先します。

`hinagata.cssMode` がテーマCSSの出力形式を制御します。この値はフロントマターの値を正とします。

| Mode        | Output                                                                        |
| ----------- | ----------------------------------------------------------------------------- |
| `style-tag` | テーマCSSを `<style>` タグとしてdocument rootの前に含めます。デフォルトです。 |
| `inline`    | 対応範囲内のテーマCSSを `style` 属性へ展開し、別CSSは返しません。             |
| `separate`  | document HTMLとCSSを分けて返します。                                          |
| `none`      | テーマCSSなしのdocument HTMLを返します。                                      |

### 段落の改行モード

`hinagata.lineBreakMode` は、Markdown段落内の通常改行を生成HTMLでどう表すかを
制御します。デフォルトは `markdown` です。

| Mode       | 段落の出力                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `markdown` | 通常改行をHTMLソース内の改行として保持します。行末の半角スペース2個または `\` で書いたMarkdownの明示的改行は `<br />` になります。 |
| `br`       | 通常改行も `<br />` に変換し、段落内の各ソース行を表示上も新しい行から開始します。                                               |
| `wbr`      | 通常改行を空白なしの `<wbr />` に変換します。Markdownの明示的改行は `<br />` のままです。                                        |

この処理はRust変換コアが段落ASTへ適用します。`.mh-paragraph` のようなテーマの
class名、CSSの `white-space`、生成HTMLを整形するときに挿入される改行には依存しません。
そのため、Preview、コピーしたHTML、PDF変換、他システムへの貼り付けで、HTMLソースの
整形状態に左右されない出力になります。

## コア・アイディア

### テーマの選択はドキュメントに属する

Markdownファイルは、フロントマターを通じて自身のテーマを選択します。

```md
---
hinagata:
  theme: default
  output: fragment
---

# タイトル

本文。
```

これにより、出力の再現性が保たれます。ドキュメント自体が、自分がどのように変換されるべきかを知っている状態になります。

現在のドラフト版フロントマターJSON Schemaは [`schemas/frontmatter.schema.json`](schemas/frontmatter.schema.json) で管理します。VS Code拡張はMarkdown先頭のフロントマター内で `hinagata` key の補完を提供し、`hinagata.theme` の値候補には `md-hinagata: Select Theme` と同じ選択可能テーマを使います。

### テーマはテンプレートのパッケージである

テーマは、以下のようなディレクトリ構造を持ちます。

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

`theme.json` ファイルでテーマの定義を行います。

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

現在のドラフト版テーマJSON Schemaは [`schemas/theme.schema.json`](schemas/theme.schema.json) で管理します。VS Code拡張が `.md-hinagata/themes/` の `theme.json` に自動で適用するため、`$schema` は不要です。ファイルに `$schema` があるとそちらが優先され、VS Codeで場所を信頼したうえでのダウンロードが必要になります。

### テンプレートには Template Interpolation を使用

テンプレートファイルの拡張子は `.hinagata` です。中身は md-hinagata の
Template Interpolation を使った HTML で、full Handlebars ではありません。
`{{name}}` は既知の値をエスケープして挿入し、`{{{name}}}` は `inner_html`
など許可された生成済み HTML だけを挿入します。helper、partial、条件分岐、
loop、未知の変数、許可されていない raw 挿入は template render error になり、
built-in の要素レンダリングに fallback します。詳細は
[`docs/template-interpolation.md`](docs/template-interpolation.md) に記載します。

`theme.json` が `.hbs` ファイルを参照する既存 theme は、変更なしでそのまま使えます。
`.hbs` は互換入力としてのみ対応し、構文は同じ Template Interpolation です。
Handlebars の lenient な挙動に依存していた場合、それらの非対応構文は対象要素全体の
fallback になるため更新が必要です。

例： `templates/h2.hinagata`

```html
<h2 id="{{id}}" class="article-heading article-heading--level2">
  {{{inner_html}}}
</h2>
```

例： `templates/codeblock.hinagata`

```html
<pre class="code-block"><code class="language-{{lang}}">{{code}}</code></pre>
```

対応する interpolation の例：

```txt
{{text}}
  エスケープされたプレーンテキスト。

{{{inner_html}}}
  Markdownの子要素から生成されたHTML。

{{code}}
  エスケープされたコードテキスト。
```

## 現在のスコープ

- VS Code拡張機能。
- 標準的なVS Code Markdownエディタ。
- `hinagata.theme` によるフロントマターベースのテーマ選択。
- 左サイドバーのテーママネージャー。
- 右サイドのテーマ適用済みプレビュー（Webview）。
- WASMにコンパイルされたRust製変換コア。
- Template Interpolation を使う編集可能な `.hinagata` テーマテンプレート。
- `.hinagata` テンプレートファイルのシンタックスハイライト。
- 同梱の `default` テーマ。
- `.md-hinagata/themes/{themeId}` 下のワークスペーステーマ。
- `Create Theme from Default` コマンド。
- ワークスペーステーマにないテンプレートを同梱の `default` テーマから作成する `Create Missing Template` コマンド。
- Markdown変更時のプレビュー更新。
- テーマファイル保存時のプレビュー更新。
- 生成されたHTMLのコピーコマンド。
- 生成されたHTMLを読み取り専用エディターに表示する `Open Generated HTML` コマンド。
- 完全なHTMLページの書き出しコマンド。
- テーママネージャーとVS Codeの「問題」パネルへの診断（Diagnostics）の表示。テンプレートのエラーを選ぶと、失敗した挿入の位置が開きます。
- テーマのすべてのテンプレートを検査する `Validate Current Theme` コマンド。
- ワークスペースの `theme.json` での補完、説明、検証。
- `hinagata.cssMode` によるCSS出力モード。
- `hinagata.lineBreakMode` による段落の改行モード。

サポートされるMarkdownブロック：

```txt
h1, h2, h3, h4, h5, h6, p, hr, codeblock, blockquote, ul, ol, li, table, tr, th, td, a, img, strong, em, code, mermaid, mermaid_image
```

`h4`、`h5`、`h6`、`hr`、`a`、`img`、`strong`、`em`、`code` のテンプレートは任意です。テーマにない場合は標準のHTMLで出力し、警告は出しません。

インライン要素のテンプレートは、入れ子を含め、その要素が現れるすべての場所に適用されます。たとえば `a` テンプレートに `<a href="{{href}}" rel="noopener">{{{inner_html}}}</a>` と書くと、すべてのMarkdownリンクの構造を制御できます。`code` はインラインコード用で、コードブロックには `codeblock` を使います。

GFMのテーブルは `table`、`tr`、`th`、`td` のテンプレートで描画します。`<thead>` と `<tbody>` は固定で出力されます。

言語が `mermaid` のフェンスドコードブロックは、任意の `mermaid` テンプレートで描画します。たとえば mermaid.js を読み込むサイト向けに `<pre class="mermaid">{{code}}</pre>` を出力できます。このテンプレートがないテーマでは、これまでどおり `codeblock` で描画します。文書は `hinagata.diagrams: image` で図の画像化を有効にできます（既定は `source`）。その場合、プレビューが同梱のmermaid.jsで図を描画し、文書の隣の `{文書名}.assets/` に画像を書き出します。生成HTMLは任意の `mermaid_image` テンプレート、または標準の `<img>` でその画像を参照します。詳しくは[拡張機能のREADME](apps/vscode-extension/README.md#mermaid-diagram-images)を参照してください。

含まれない機能：

- WYSIWYG編集。
- CLI。
- テーマパッケージのインポート/エクスポート。
- `.hinagata-theme` パッケージ。
- 高度なシンタックスハイライト。
- プレビュー要素からテンプレートへのジャンプ機能。
- 左サイドバーのコードエディタ。

## VS Codeでの体験

<img width="3594" height="2078" alt="image" src="https://github.com/user-attachments/assets/2258a287-06bf-4b5f-947a-107ec43322b8" />

左サイドバーはテーママネージャー兼インスペクターとして機能します。テンプレートファイルは通常のVS Codeエディタで開かれるため、編集、差分比較、検索、フォーマット、GitワークフローなどはVS Codeネイティブの機能がそのまま利用できます。

## テーマの解決順序

テーマの解決順序は以下です。

```txt
1. ワークスペース/.md-hinagata/themes/{themeId}（信頼されたワークスペースのみ）
2. 同梱テーマ/{themeId}
```

信頼されていないワークスペースでは、ワークスペーステーマの読み込みは無効になります。同梱テーマ、プレビュー、コピー機能は利用できます。

## リポジトリ構造

トップレベル構成：

```txt
md-hinagata/
  package.json
  pnpm-workspace.yaml
  Cargo.toml
  README.md
  README.ja.md

  apps/
    vscode-extension/

  crates/
    md-hinagata-core/
    md-hinagata-wasm/

  themes/
    default/

  examples/
    basic/

  schemas/

  docs/
```

## 開発セットアップ

前提条件：

- Node.js 22 または 24（`pnpm` 10.x を使用）。
- Cargoを含むRustツールチェーン。
- WASMブリッジビルド用の `wasm-bindgen` CLI `0.2.130`。

JavaScriptワークスペースの依存関係をインストール：

```bash
pnpm install
```

Rustワークスペースを確認：

```bash
cargo check --workspace
```

拡張機能用のRustブリッジをビルドする際、WASMブリッジCLIをインストール：

```bash
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

現在のワークスペースのチェックを実行：

```bash
pnpm run check
pnpm run format
pnpm run lint
pnpm run test
```

`pnpm run format` はVS Code拡張機能とRustワークスペースの両方を整形します。`pnpm run lint` は拡張機能に対してBiomeを実行し、その後RustのフォーマットとClippyの警告を検証します。

VS Code拡張機能のバンドルをビルド：

```bash
pnpm run build
```

WASMブリッジをビルドし、生成されたモジュールをVS Code拡張機能にコピー：

```bash
pnpm run build:wasm
```

生成されたWASMファイルは `apps/vscode-extension/wasm/` に出力され、Gitコミットの対象にはなりません。

VS Code拡張機能ホストのE2Eスモークテストを実行：

```bash
pnpm run test:e2e
```

これにより、`examples/basic` を一時ワークスペースにコピーし、ローカルの拡張機能を含むVS Codeを起動し、コントリビュートされたコマンドを検証し、`sample.md` に対してプレビュー、HTMLコピー、`Create Theme from Default` を実行します。LinuxのCI環境では、このコマンドは `xvfb` 下で実行されます。

### 拡張機能開発ホスト

VS Codeでリポジトリのルートを開き、F5キーを押すか、「実行とデバッグ」から `Run md-hinagata Extension` を選択します。

この起動設定は `apps/vscode-extension` から拡張機能開発ホストを開始し、起動前に `md-hinagata: build extension` タスクを実行します。これにより、VSIXをパッケージ化することなく拡張機能バンドルをビルドします。

同梱のサンプルを使用してRust/WASMの変換パスを試すには、「実行とデバッグ」から `Run md-hinagata Extension (Basic Example)` を選択してください。これにより、`examples/basic` がワークスペースとして開かれ、`sample.md` が開かれます。起動前に `md-hinagata: prepare basic example` タスクが実行されるため、ワークスペーステーマ `.md-hinagata/themes/basic` が利用可能な状態になります。

拡張機能開発ホストでの確認手順：

1. 基本サンプルの起動設定を使用している場合、`sample.md` がアクティブであることを確認します。
2. `md-hinagata` アクティビティバーコンテナとテーママネージャービューが表示されていることを確認します。
3. コマンドパレットから `md-hinagata: Open Preview` を実行します。
4. テーマCSSを含む生成HTMLを `expected.html` と比較します。
5. コマンドパレットに `md-hinagata: Copy Generated HTML` と `md-hinagata: Select Theme` が表示されることを確認します。

## Rustコア

編集機能にはRustを使用していません。編集そのものはVS Codeが担います。

Rustは以下の変換エンジンに使用されます。

- Markdownおよびフロントマターのパース。
- テーマテンプレートのレンダリング。
- HTML生成。
- 診断（Diagnostics）。
- 将来的なCLIおよびCI統合。
- 将来的な一括エクスポート。

VS Code拡張機能はVS Code固有の処理を担当すべきであり、Rustコアはエディタに依存しない状態を維持すべきです。

```txt
VS Code拡張機能:
  ファイルを読み込む
  Webviewを管理する
  フロントマターを更新する
  ワークスペースパスを解決する

Rustコア:
  Markdownとテーマパッケージを受け取る
  HTMLを生成する
  診断結果を返す
```

## セキュリティモデル

md-hinagataはMarkdown、HTML、CSS、およびテンプレートを扱うため、セキュリティを考慮した設計になっています。

現在のデフォルト設定：

- 生のHTML（Raw HTML）はデフォルトで無効。
- ワークスペーステーマは信頼されたワークスペースでのみ許可。
- WebviewのCSP（コンテンツセキュリティポリシー）を必須化。
- Webviewのローカルリソースアクセスは、拡張機能が管理するリソースと、図の画像を使う文書の画像ディレクトリに制限。
- プレビューはスクリプトを実行しない。例外は、`hinagata.diagrams: image` の文書に未描画の図がある間だけ動く、同梱の図描画スクリプト。生成HTML内のスクリプトは実行されない。
- 図の画像を書き出すのは、有効にした文書だけ、かつ信頼されたワークスペースだけ。
- プレビューHTMLは一般的なブラウザページではなく、VS Code Webview内で表示。

## ロードマップ

リリース済みの変更は[変更履歴](apps/vscode-extension/CHANGELOG.md)を参照してください。
以下の計画は変わることがあります。

### 0.5.x

VS Codeの外での利用。

- CLI。
- CIによる検証。
- 一括エクスポート。

### それ以降

- コードブロックのシンタックスハイライト。
- テーマパッケージのインポート/エクスポートとパッケージ形式。
- ユーザー共通のテーマディレクトリ。
- プレビュー要素からテンプレートへのジャンプ。
- Desktopアプリ。

## ライセンス

md-hinagataは以下のいずれかを選択して利用できます。

- [MIT](./LICENSE-MIT)
- [Apache-2.0](./LICENSE-APACHE)

特に明記されていない限り、コード、同梱テーマ、examples は MIT OR Apache-2.0
の下で提供されます。ユーザーが作成したコンテンツおよび生成されたHTMLに対して、
ツールのライセンスは権利を主張しません。適用範囲の詳細は
[Licensing](./docs/licensing.md) を参照してください。
