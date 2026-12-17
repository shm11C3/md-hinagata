# md-hinagata バックログ

> Related documents: `docs/requirements.ja.md`, `docs/design.ja.md`

進行中・予定済みの作業は GitHub Issues と Milestones で管理します。

このドキュメントには、まだ Issue 化していないアイデアと、未決の判断だけを置きます。
Issue 化した項目や実装済みの項目は、このドキュメントから削除してください。

`0.1.0` MVP のタスク一覧は GitHub Issue #1〜#32 として完了済みです。
以前の版は git history に残っています。

---

## 1. Issue で管理中のテーマ

以下はすでに Issue があるため、ここでは扱いません。

| テーマ | Issue |
|---|---|
| `.hinagata` template file format への移行 | #164, #165, #166, #167 |
| inline elements (`a`, `img`, `strong`, `em`, `code`) の template 化 | #135 |
| `hr` template と `h4`〜`h6` | #137 |
| code block highlighting | #103, #104, #105, #106, #107 |

---

## 2. 未 Issue 化のバックログ

### 2.1 Theme management

- 現在選択中 theme からの複製 (`Duplicate Theme`)。
- 不足 template の個別作成 (`Create Missing Template`)。
- 既存 theme の上書き、merge、repair。
- workspace theme と bundled theme の差分表示。
- user configured theme paths。
- global user theme directory。

### 2.2 Theme Manager

- 左パネルから Open Preview、Select Theme、Copy Generated HTML を実行できるようにする。
  現在の Theme Manager から実行できる command は Create Theme from Default と template file を開く操作だけです。

### 2.3 Validation and diagnostics

- `Validate Current Theme` command。
- extension 側での `theme.json` schema validation。
- template variable validation と、未使用の required variable の warning。
- VS Code Problems (`DiagnosticCollection`) 連携。
- Missing template、invalid frontmatter、transform error のメッセージ改善。

### 2.4 Output

- `Open Generated HTML` panel。
- `Export HTML Fragment` command。
- `Export Full HTML` command (document template を使う)。

### 2.5 CLI

- `md-hinagata-cli` crate。
- `build`、`validate-theme`、`export` (glob 入力) の各 command。
- CI で使える exit code の設計。

### 2.6 Theme package

- theme package の export / import。
- import 時の zip slip 対策、file size limit、allowed extension policy。

### 2.7 Preview inspector

- Preview 要素の click で対応 template を開く。
- Markdown block と HTML output の対応関係の表示。
- template variable inspector、Markdown token inspector。

### 2.8 Advanced theme editor

- 左パネル内の軽量 template editor。
- GUI での class name 編集。
- design token を `theme.json` に持たせるか、CSS variables editor を用意するか。

### 2.9 Product expansion

- Web App、Tauri standalone app。
- CMS、newsletter、design system 向けの preset theme。

---

## 3. 未決の判断

- [ ] theme package の拡張子を `.md-hinagata-theme` にするか `.hinagata-theme` にするか。
- [ ] full HTML export で document template を必須にするか。
- [ ] CLI の command 名を `md-hinagata` にするか `hinagata` にするか。
