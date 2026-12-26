import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import * as vscode from "vscode";

const COMMAND_IDS = [
  "md-hinagata.openPreview",
  "md-hinagata.copyGeneratedHtml",
  "md-hinagata.selectTheme",
  "md-hinagata.createThemeFromDefault",
  "md-hinagata.exportDiagramImages",
  "md-hinagata.exportFullHtml",
  "md-hinagata.validateTheme",
  "md-hinagata.createMissingTemplate",
  "md-hinagata.openGeneratedHtml",
] as const;

const PREVIEW_PANEL_TITLE = "md-hinagata Preview";
const E2E_PERFORMANCE_SECTION_COUNT = 400;
const E2E_PREVIEW_UPDATE_LIMIT_MS = 5_000;

export async function run(): Promise<void> {
  const extension = assertExtensionInstalled();
  await openBasicSample();
  await assertExtensionActivatedByMarkdown(extension);
  await assertCommandsRegistered();
  await assertPreviewAndCopyCommandsRun();
  await assertCommandsRefreshVisibleMarkdownWhenVisibleFileChangesWithoutFocus();
  await assertThemeStateFollowsSwitchedMarkdownFiles();
  await assertCommandsUseVisibleMarkdownWhenAnotherEditorIsActive();
  await assertCommandsUseLastMarkdownWhenNoEditorIsActive();
  await assertLargePreviewUpdatePerformance();
  await assertCreateThemeFromDefaultCommandRuns();
  await assertProblemsFollowThemeErrors();
  await assertThemeIsValidated();
  await assertThemeSchemaIsApplied();
  await assertMissingTemplatesAreCreated();
  await assertGeneratedHtmlIsShown();
  await assertThemeWithoutCssIsUsed();
  await assertTemplateLanguageHighlightsInterpolation();
  await assertDiagramImagesAreExported();
  await assertFullHtmlIsExported();
}

interface CapturedToken {
  /** Token text. */
  c: string;
  /** Space-separated scopes. */
  t: string;
}

/**
 * Checks tokens with the command that VS Code uses for its own grammar tests,
 * so the template grammar runs on top of the real HTML grammar.
 */
async function assertTemplateLanguageHighlightsInterpolation(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const templateUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "language.hinagata"),
  );
  await writeFile(
    templateUri.fsPath,
    [
      '<h2 id="{{id}}" class="日本 {{ level }}">',
      "  {{{inner_html}}} \\{{literal}} \\{{{literal}}}",
      "</h2>",
      "{{#if condition}}",
      "<!-- {{text}} -->",
      "{{",
      "  lang",
      "  extra",
      "}}",
      "{{ } before }} {{ behind } }} {{ joined} }}",
      "{{}} {{ }} {{{ }}} {{",
      "}} {{{ inner }} }}}",
      "<p>after</p>",
    ].join("\n"),
    "utf8",
  );

  const document = await vscode.workspace.openTextDocument(templateUri);
  assert.equal(document.languageId, "hinagata");
  await vscode.window.showTextDocument(document);

  const tokens = await vscode.commands.executeCommand<CapturedToken[]>(
    "_workbench.captureSyntaxTokens",
    templateUri,
  );
  const assertToken = (
    text: string,
    includes: readonly string[],
    excludes: readonly string[] = [],
  ) => {
    const candidates = tokens.filter((token) => token.c.trim() === text);
    assert.ok(
      candidates.some(
        (token) =>
          includes.every((scope) => token.t.includes(scope)) &&
          excludes.every((scope) => !token.t.includes(scope)),
      ),
      `'${text}' should have ${includes.join(", ")} without ${excludes.join(", ") || "exclusions"}; got ${JSON.stringify(candidates)}.`,
    );
  };

  const escaped = "meta.interpolation.escaped.hinagata";
  const raw = "meta.interpolation.raw.hinagata";
  assertToken("h2", ["entity.name.tag"]);
  assertToken("class", ["entity.other.attribute-name"]);
  assertToken("日本", ["string.quoted.double.html"], ["meta.interpolation"]);
  assertToken("id", ["variable.other.hinagata", escaped, "string.quoted"]);
  assertToken("level", ["variable.other.hinagata", escaped]);
  assertToken("{{{", [raw], [escaped]);
  assertToken("inner_html", ["variable.other.hinagata", raw], [escaped]);
  assertToken("\\{{", ["constant.character.escape.hinagata"], [escaped]);
  assertToken("\\{{{", ["constant.character.escape.hinagata"], [raw]);
  assertToken("#if", ["invalid.illegal.unsupported-syntax.hinagata"]);
  assertToken("condition", ["invalid.illegal.unsupported-syntax.hinagata"]);
  assertToken("text", ["variable.other.hinagata", "comment.block"]);
  assertToken("lang", ["variable.other.hinagata", escaped]);
  assertToken("extra", ["invalid.illegal.unsupported-syntax.hinagata"]);
  // Stray braces before and after a name, and insertions without a name.
  const countInvalid = (text: string, scope: string) =>
    tokens.filter(
      (token) =>
        token.c.trim() === text &&
        token.t.includes(scope) &&
        token.t.includes("invalid.illegal.unsupported-syntax.hinagata"),
    ).length;
  assert.equal(countInvalid("}", escaped), 2);
  assert.equal(countInvalid("}}", escaped), 3);
  assert.equal(countInvalid("}}}", raw), 1);
  assert.equal(countInvalid("}}", raw), 1);
  assertToken("before", ["invalid.illegal.unsupported-syntax.hinagata"]);
  assertToken("behind", ["variable.other.hinagata", escaped]);
  assertToken("joined}", ["invalid.illegal.unsupported-syntax.hinagata"]);
  assertToken("after", ["text.html.hinagata"], ["meta.interpolation"]);
}

function assertExtensionInstalled(): vscode.Extension<unknown> {
  const extension = vscode.extensions.all.find(
    (candidate) =>
      candidate.packageJSON?.name === "md-hinagata-vscode-extension",
  );

  assert.ok(extension, "md-hinagata extension should be installed.");
  assertPackagedExtensionSource(extension);
  return extension;
}

function assertPackagedExtensionSource(
  extension: vscode.Extension<unknown>,
): void {
  if (process.env.MD_HINAGATA_E2E_MODE !== "packaged") {
    return;
  }

  const sourcePath = process.env.MD_HINAGATA_EXTENSION_SOURCE_PATH;
  assert.ok(sourcePath, "packaged E2E should provide the source path.");
  assert.notEqual(
    path.resolve(extension.extensionPath),
    path.resolve(sourcePath),
    "packaged E2E should load md-hinagata from an installed VSIX, not the source extensionDevelopmentPath.",
  );

  const extensionsDir = process.env.MD_HINAGATA_E2E_EXTENSIONS_DIR;
  assert.ok(extensionsDir, "packaged E2E should provide the extensions dir.");
  assert.ok(
    isWithinDirectory(extensionsDir, extension.extensionPath),
    `packaged E2E should install md-hinagata under ${extensionsDir}; actual path was ${extension.extensionPath}.`,
  );
}

async function assertExtensionActivatedByMarkdown(
  extension: vscode.Extension<unknown>,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (extension.isActive) {
      return;
    }

    await delay(25);
  }

  assert.fail("md-hinagata should activate after opening a Markdown document.");
}

async function openBasicSample(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  const sampleUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "sample.md"),
  );
  const document = await showMarkdownDocument(sampleUri);
  assert.equal(document.uri.fsPath, sampleUri.fsPath);
}

async function assertCommandsRegistered(): Promise<void> {
  const commands = await vscode.commands.getCommands(false);

  for (const commandId of COMMAND_IDS) {
    assert.ok(
      commands.includes(commandId),
      `${commandId} should be visible as a registered command.`,
    );
  }
}

async function assertPreviewAndCopyCommandsRun(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);
  await openBasicSample();

  const generatedHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /\.basic-heading/,
  });
  const expectedHtml = await readFile(
    path.join(workspaceFolder.uri.fsPath, "expected.html"),
    "utf8",
  );

  assert.equal(
    normalizeGeneratedHtml(generatedHtml),
    normalizeGeneratedHtml(expectedHtml),
  );
  assert.match(generatedHtml, /<style>/);
  assert.match(generatedHtml, /\.basic-heading/);
}

async function assertThemeStateFollowsSwitchedMarkdownFiles(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await waitForNoActiveTextEditor();
  await waitForNoVisibleTextEditors();

  const basicUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "e2e-switch-basic.md"),
  );
  const releaseUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "e2e-switch-release.md"),
  );
  await writeFile(
    basicUri.fsPath,
    createThemeSwitchMarkdown({
      title: "Basic switch smoke",
      themeId: "basic",
    }),
    "utf8",
  );
  await writeFile(
    releaseUri.fsPath,
    createThemeSwitchMarkdown({
      title: "Release switch smoke",
      themeId: "release-note",
    }),
    "utf8",
  );

  await closePreviewTabs(PREVIEW_PANEL_TITLE);
  await showMarkdownDocument(basicUri);
  await waitForSingleVisibleMarkdownEditor(basicUri.fsPath);
  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);
  const basicHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /basic-heading--h1/,
  });
  assert.match(basicHtml, /basic-heading--h1/);
  assert.doesNotMatch(basicHtml, /release-heading--h1/);

  await closePreviewTabs(PREVIEW_PANEL_TITLE);
  await showMarkdownDocument(releaseUri);
  await waitForSingleVisibleMarkdownEditor(releaseUri.fsPath);
  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);
  const releaseHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /release-heading--h1/,
  });
  assert.match(releaseHtml, /release-heading--h1/);
  assert.doesNotMatch(releaseHtml, /basic-heading--h1/);

  const selectedTheme = await vscode.commands.executeCommand<string>(
    "md-hinagata.selectTheme",
    "docs-clean",
  );
  assert.equal(selectedTheme, "docs-clean");
  const selectedHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /docs-heading--h1/,
  });
  assert.match(selectedHtml, /docs-heading--h1/);

  const basicDocument = await vscode.workspace.openTextDocument(basicUri);
  const releaseDocument = await vscode.workspace.openTextDocument(releaseUri);
  assert.match(basicDocument.getText(), /theme: basic/);
  assert.match(releaseDocument.getText(), /theme: docs-clean/);

  await closePreviewTabs(PREVIEW_PANEL_TITLE);
  await showMarkdownDocument(basicUri);
  await waitForSingleVisibleMarkdownEditor(basicUri.fsPath);
  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);
  const switchedBackHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /basic-heading--h1/,
  });
  assert.match(switchedBackHtml, /basic-heading--h1/);
  assert.doesNotMatch(switchedBackHtml, /docs-heading--h1/);

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await waitForNoActiveTextEditor();
  await waitForNoVisibleTextEditors();
}

async function assertCommandsUseVisibleMarkdownWhenAnotherEditorIsActive(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  await closePreviewTabs(PREVIEW_PANEL_TITLE);
  await openBasicSample();
  const sampleUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "sample.md"),
  );
  await showPlainTextDocumentBeside("visible-markdown-notes.txt");
  assert.equal(
    vscode.window.activeTextEditor?.document.languageId,
    "plaintext",
  );
  await waitForSingleVisibleMarkdownEditor(sampleUri.fsPath);

  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);

  const selectedTheme = await vscode.commands.executeCommand<string>(
    "md-hinagata.selectTheme",
    "default",
  );
  assert.equal(selectedTheme, "default");

  const sampleDocument = await vscode.workspace.openTextDocument(sampleUri);
  assert.match(sampleDocument.getText(), /theme: default/);
}

async function assertCommandsRefreshVisibleMarkdownWhenVisibleFileChangesWithoutFocus(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await openBasicSample();
  const sampleUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "sample.md"),
  );
  await showPlainTextDocumentBeside("switch-theme-notes.txt");
  assert.equal(
    vscode.window.activeTextEditor?.document.languageId,
    "plaintext",
  );
  await waitForSingleVisibleMarkdownEditor(sampleUri.fsPath);

  const knowledgeBaseUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "knowledge-base.md"),
  );
  const knowledgeBaseDocument =
    await vscode.workspace.openTextDocument(knowledgeBaseUri);
  await vscode.window.showTextDocument(knowledgeBaseDocument, {
    preserveFocus: true,
    preview: false,
    viewColumn: vscode.ViewColumn.One,
  });
  assert.equal(
    vscode.window.activeTextEditor?.document.languageId,
    "plaintext",
  );
  await waitForSingleVisibleMarkdownEditor(knowledgeBaseUri.fsPath);

  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);

  const selectedTheme = await vscode.commands.executeCommand<string>(
    "md-hinagata.selectTheme",
    "default",
  );
  assert.equal(selectedTheme, "default");

  const updatedKnowledgeBaseDocument =
    await vscode.workspace.openTextDocument(knowledgeBaseUri);
  assert.match(updatedKnowledgeBaseDocument.getText(), /theme: default/);

  const sampleDocument = await vscode.workspace.openTextDocument(sampleUri);
  assert.match(sampleDocument.getText(), /theme: basic/);

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}

async function assertCommandsUseLastMarkdownWhenNoEditorIsActive(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await waitForNoActiveTextEditor();
  await closePreviewTabs(PREVIEW_PANEL_TITLE);
  await openBasicSample();
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await waitForNoActiveTextEditor();

  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);

  const selectedTheme = await vscode.commands.executeCommand<string>(
    "md-hinagata.selectTheme",
    "basic",
  );
  assert.equal(selectedTheme, "basic");
}

async function waitForNoActiveTextEditor(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (vscode.window.activeTextEditor === undefined) {
      return;
    }

    await delay(25);
  }

  assert.fail("Expected no active text editor.");
}

async function waitForNoVisibleTextEditors(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (vscode.window.visibleTextEditors.length === 0) {
      return;
    }

    await delay(25);
  }

  assert.fail("Expected no visible text editors.");
}

async function assertCreateThemeFromDefaultCommandRuns(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  const createdThemeId = "e2e-theme";
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await openBasicSample();
  const sampleUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "sample.md"),
  );
  await showPlainTextDocumentBeside("create-theme-notes.txt");
  assert.equal(
    vscode.window.activeTextEditor?.document.languageId,
    "plaintext",
  );
  await waitForSingleVisibleMarkdownEditor(sampleUri.fsPath);
  await vscode.commands.executeCommand("md-hinagata.createThemeFromDefault", {
    themeId: createdThemeId,
    workspaceFolderUri: workspaceFolder.uri.toString(),
  });

  const createdThemeRoot = path.join(
    workspaceFolder.uri.fsPath,
    ".md-hinagata",
    "themes",
    createdThemeId,
  );
  const createdManifest = JSON.parse(
    await readFile(path.join(createdThemeRoot, "theme.json"), "utf8"),
  ) as { id?: string; name?: string };
  assert.equal(createdManifest.id, createdThemeId);
  assert.equal(createdManifest.name, "E2e Theme");

  const createdStyles = await readFile(
    path.join(createdThemeRoot, "styles.css"),
    "utf8",
  );
  assert.match(createdStyles, /\.mh-document/);
  assert.match(createdStyles, /\.mh-heading/);

  for (const templateName of [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "strong",
    "em",
    "code",
    "p",
    "codeblock",
    "blockquote",
    "ul",
    "ol",
    "li",
  ]) {
    const templateSource = await readFile(
      path.join(createdThemeRoot, "templates", `${templateName}.hinagata`),
      "utf8",
    );
    assert.ok(
      templateSource.trim().length > 0,
      `${templateName}.hinagata should be copied.`,
    );
  }

  const sampleDocument = await vscode.workspace.openTextDocument(sampleUri);
  assert.match(sampleDocument.getText(), /theme: e2e-theme/);

  await openBasicSample();
  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);
  await openBasicSample();
  const generatedHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /mh-heading--h1/,
  });
  assert.match(generatedHtml, /mh-heading--h1/);
  assert.match(generatedHtml, /mh-codeblock/);
}

/** Breaks and repairs a theme in editors, as a theme author does. */
async function assertProblemsFollowThemeErrors(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const themeUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    ".md-hinagata/themes/e2e-theme",
  );
  const manifestUri = vscode.Uri.joinPath(themeUri, "theme.json");
  const templateUri = vscode.Uri.joinPath(themeUri, "templates/h2.hinagata");
  const documentUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    "e2e-problems.md",
  );
  await writeFile(
    documentUri.fsPath,
    "---\nhinagata:\n  theme: e2e-theme\n  cssMode: unknown\n---\n\n## One\n\n## Two\n",
    "utf8",
  );

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await showMarkdownDocument(documentUri);
  const [cssMode] = await waitForProblems(documentUri, 1);
  assert.equal(cssMode?.code, "unsupported-css-mode");
  assert.equal(cssMode.severity, vscode.DiagnosticSeverity.Warning);

  // Both headings fail, but the template has one problem to fix.
  const template = await readFile(templateUri.fsPath, "utf8");
  await replaceAndSave(templateUri, "<h2>\n  日本😀 {{titel}}\n</h2>\n");
  const [templateError] = await waitForProblems(templateUri, 1);
  assert.equal(templateError?.code, "template-render-error");
  assert.equal(templateError.severity, vscode.DiagnosticSeverity.Error);
  const templateDocument = await vscode.workspace.openTextDocument(templateUri);
  assert.equal(templateDocument.getText(templateError.range), "{{titel}}");
  await replaceAndSave(templateUri, template);
  await waitForProblems(templateUri, 0);

  const manifest = await readFile(manifestUri.fsPath, "utf8");
  await replaceAndSave(manifestUri, "{");
  await waitForProblems(manifestUri, 1);
  await replaceAndSave(manifestUri, manifest);
  await waitForProblems(manifestUri, 0);
  await waitForProblems(documentUri, 1);

  // A language change closes the document and opens it again.
  const document = await vscode.workspace.openTextDocument(documentUri);
  await vscode.window.showTextDocument(document, { preview: false });
  await vscode.languages.setTextDocumentLanguage(document, "plaintext");
  await waitForProblems(documentUri, 0);
  await vscode.languages.setTextDocumentLanguage(document, "markdown");
  await waitForProblems(documentUri, 1);

  await openBasicSample();
  await waitForProblems(documentUri, 0);
}

/** Uses problems in templates that the current document does not render. */
async function assertThemeIsValidated(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const themeUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    ".md-hinagata/themes/e2e-theme",
  );
  const manifestUri = vscode.Uri.joinPath(themeUri, "theme.json");
  const templateUri = vscode.Uri.joinPath(themeUri, "templates/h3.hinagata");
  const documentUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    "e2e-validation.md",
  );
  await writeFile(
    documentUri.fsPath,
    "---\nhinagata:\n  theme: e2e-theme\n---\n\nText\n",
    "utf8",
  );
  const validate = () =>
    vscode.commands.executeCommand<boolean>("md-hinagata.validateTheme");

  await showMarkdownDocument(documentUri);
  assert.equal(await validate(), true, "The copied theme should be valid.");

  const template = await readFile(templateUri.fsPath, "utf8");
  const manifest = await readFile(manifestUri.fsPath, "utf8");
  await replaceAndSave(
    manifestUri,
    manifest.replace('"templates": {', '"templates": {\n    "h7": "h7",'),
  );
  await replaceAndSave(templateUri, "日本😀 {{titel}}\n{{{text}}}\n");
  assert.equal(await validate(), false);
  const problems = await waitForProblems(templateUri, 2);
  const templateDocument = await vscode.workspace.openTextDocument(templateUri);
  assert.deepEqual(
    problems.map(({ range }) => templateDocument.getText(range)),
    ["{{titel}}", "{{{text}}}"],
  );
  // An unknown key, whose template file is also missing.
  await waitForProblems(manifestUri, 2);

  await replaceAndSave(templateUri, template);
  await waitForProblems(templateUri, 0);
  await replaceAndSave(manifestUri, manifest);
  await waitForProblems(manifestUri, 0);
  assert.equal(await validate(), true);
}

async function assertThemeSchemaIsApplied(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const themeUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    ".md-hinagata/themes/e2e-theme/theme.json",
  );
  const otherUri = vscode.Uri.joinPath(workspaceFolder.uri, "theme.json");
  const manifest = await readFile(themeUri.fsPath, "utf8");
  const invalid = manifest.replace('"version": "', '"version": 1, "x": "');
  assert.notEqual(invalid, manifest);
  await writeFile(otherUri.fsPath, invalid, "utf8");

  // VS Code sets no source for schema problems.
  const isJsonProblem = ({ source }: vscode.Diagnostic) =>
    source !== "md-hinagata";
  await vscode.window.showTextDocument(otherUri);
  await replaceAndSave(themeUri, invalid);
  const [problem] = await waitForProblems(themeUri, 1, isJsonProblem);
  const document = await vscode.workspace.openTextDocument(themeUri);
  assert.equal(document.getText(problem?.range), "1");
  await waitForProblems(otherUri, 0, isJsonProblem);

  await replaceAndSave(themeUri, manifest);
  await waitForProblems(themeUri, 0, isJsonProblem);
  const keys = '"templates": {';
  const position = document.positionAt(manifest.indexOf(keys) + keys.length);
  const completions =
    await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      themeUri,
      position,
    );
  const labels = completions.items.map(({ label }) =>
    typeof label === "string" ? label : label.label,
  );
  assert.ok(
    labels.includes("mermaid_image"),
    `Template keys should be completed: ${labels.join(", ")}`,
  );
}

async function assertMissingTemplatesAreCreated(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const themeUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    ".md-hinagata/themes/docs-clean",
  );
  const documentUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    "e2e-missing-template.md",
  );
  await writeFile(
    documentUri.fsPath,
    "---\nhinagata:\n  theme: docs-clean\n---\n\n| Head |\n|---|\n| Cell |\n",
    "utf8",
  );
  await showMarkdownDocument(documentUri);
  await waitForProblems(documentUri, 1);

  const templateKeys = ["table", "tr", "th", "td"];
  assert.deepEqual(
    await vscode.commands.executeCommand("md-hinagata.createMissingTemplate", {
      templateKeys,
    }),
    templateKeys,
  );
  await waitForProblems(documentUri, 0);
  await vscode.commands.executeCommand("md-hinagata.copyGeneratedHtml");
  assert.match(await vscode.env.clipboard.readText(), /<table class="/);
  assert.equal(
    await vscode.commands.executeCommand("md-hinagata.validateTheme"),
    true,
  );

  await vscode.commands.executeCommand("md-hinagata.createMissingTemplate", {
    templateKeys: ["hr"],
  });
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    vscode.Uri.joinPath(themeUri, "templates/hr.hinagata").fsPath,
  );
}

async function assertGeneratedHtmlIsShown(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  const documentUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    "e2e-generated-html.md",
  );
  const createMarkdown = (cssMode: string) =>
    `---\nhinagata:\n  theme: basic\n  cssMode: ${cssMode}\n---\n\n# Mode ${cssMode}\n`;
  await writeFile(documentUri.fsPath, createMarkdown("style-tag"), "utf8");
  const markdown = await showMarkdownDocument(documentUri);

  assert.equal(
    await vscode.commands.executeCommand("md-hinagata.openGeneratedHtml"),
    true,
  );
  const getView = () =>
    vscode.window.visibleTextEditors.find(
      ({ document }) => document.uri.scheme === "md-hinagata-html",
    );
  assert.equal(getView()?.document.languageId, "html");
  const waitForText = async (pattern: RegExp): Promise<void> => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      if (pattern.test(getView()?.document.getText() ?? "")) {
        return;
      }
      await delay(25);
    }
    assert.match(getView()?.document.getText() ?? "", pattern);
  };

  for (const cssMode of ["style-tag", "inline", "separate", "none"]) {
    const pattern = new RegExp(`Mode ${cssMode}\\s*<`);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      documentUri,
      new vscode.Range(0, 0, markdown.lineCount, 0),
      createMarkdown(cssMode),
    );
    await vscode.workspace.applyEdit(edit);
    // The view has to follow the edit before a command refreshes the document.
    await waitForText(pattern);
    const shownHtml = getView()?.document.getText();
    assert.equal(
      vscode.window.activeTextEditor?.document.uri.toString(),
      documentUri.toString(),
    );
    await vscode.commands.executeCommand("md-hinagata.copyGeneratedHtml");
    assert.equal(shownHtml, await vscode.env.clipboard.readText());
  }

  const templatePath = vscode.Uri.joinPath(
    workspaceFolder.uri,
    ".md-hinagata/themes/basic/templates/h1.hinagata",
  );
  const template = await readFile(templatePath.fsPath, "utf8");
  await replaceAndSave(
    templatePath,
    template.replace("{{text}}", "Changed {{text}}"),
  );
  await waitForText(/Changed Mode none/);
  await replaceAndSave(templatePath, template);
  await waitForText(/^\s*Mode none/m);

  // Focusing the view keeps its content, and closing it does not ask to save.
  const view = getView();
  assert.ok(view);
  const html = view.document.getText();
  await vscode.window.showTextDocument(view.document, view.viewColumn);
  await delay(300);
  assert.equal(vscode.window.activeTextEditor?.document, view.document);
  assert.equal(view.document.getText(), html);
  assert.equal(view.document.isDirty, false);
  await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  assert.equal(getView(), undefined);
}

async function assertThemeWithoutCssIsUsed(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const themeUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    ".md-hinagata/themes/plain",
  );
  await vscode.workspace.fs.createDirectory(themeUri);
  await writeFile(
    vscode.Uri.joinPath(themeUri, "theme.json").fsPath,
    JSON.stringify({
      id: "plain",
      name: "Plain",
      version: "1",
      templates: { p: "p.hinagata" },
    }),
    "utf8",
  );
  await writeFile(
    vscode.Uri.joinPath(themeUri, "p.hinagata").fsPath,
    '<p class="plain">{{{inner_html}}}</p>',
    "utf8",
  );
  const documentUri = vscode.Uri.joinPath(workspaceFolder.uri, "e2e-plain.md");
  await writeFile(
    documentUri.fsPath,
    "---\nhinagata:\n  theme: plain\n---\n\nText\n",
    "utf8",
  );
  await showMarkdownDocument(documentUri);

  assert.equal(
    await vscode.commands.executeCommand("md-hinagata.validateTheme"),
    true,
  );
  await vscode.commands.executeCommand("md-hinagata.copyGeneratedHtml");
  assert.equal(
    await vscode.env.clipboard.readText(),
    '<p class="plain">Text</p>',
  );
}

async function replaceAndSave(uri: vscode.Uri, text: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  const end = document.positionAt(document.getText().length);
  assert.ok(
    await editor.edit((edit) => {
      edit.replace(new vscode.Range(new vscode.Position(0, 0), end), text);
    }),
  );
  assert.ok(await document.save());
}

async function waitForProblems(
  uri: vscode.Uri,
  count: number,
  isExpected = ({ source }: vscode.Diagnostic) => source === "md-hinagata",
): Promise<vscode.Diagnostic[]> {
  const deadline = Date.now() + 5_000;
  let problems: vscode.Diagnostic[] = [];
  while (Date.now() < deadline) {
    problems = vscode.languages.getDiagnostics(uri).filter(isExpected);
    if (problems.length === count) {
      return problems;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(
    `Expected ${count} problems in ${uri.fsPath}: ${JSON.stringify(problems)}`,
  );
}

async function assertDiagramImagesAreExported(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const workspaceRoot = workspaceFolder.uri.fsPath;

  // Preview must never run scripts from Generated HTML. The webview API can be
  // acquired only once, so if one of these ran, the bundled renderer could not
  // start and no image would be created.
  const themeTemplatePath = path.join(
    workspaceRoot,
    ".md-hinagata/themes/e2e-theme/templates/p.hinagata",
  );
  await writeFile(
    themeTemplatePath,
    `${await readFile(themeTemplatePath, "utf8")}
<script>acquireVsCodeApi();</script>
<img src="missing.png" alt="" onerror="acquireVsCodeApi()">
`,
    "utf8",
  );

  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  const sourceUri = await writeDiagramDocument("e2e-diagram-source.md", "");
  await showMarkdownDocument(sourceUri);
  assert.equal(await exportDiagramImages(), false);
  await copyActiveMarkdownGeneratedHtml({ expectedPattern: /accTitle/ });

  const imageUri = await writeDiagramDocument(
    "e2e-diagrams.md",
    "  diagrams: image\n",
  );
  await showMarkdownDocument(imageUri);
  const sourceHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /accTitle/,
  });
  assert.match(sourceHtml, /<script>acquireVsCodeApi\(\);<\/script>/);
  assert.deepEqual(await listDiagramFiles(workspaceRoot), []);

  assert.equal(await exportDiagramImages(), true);
  const [pngName, ...otherFiles] = await listDiagramFiles(workspaceRoot);
  assert.ok(pngName, "export should write an image.");
  assert.deepEqual(otherFiles, []);
  assert.match(pngName, /^mermaid-[0-9a-f]{16}\.png$/);
  const pngPath = path.join(workspaceRoot, "e2e-diagrams.assets", pngName);
  const png = await readFile(pngPath);
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
  const width = png.readUInt32BE(16) / 2;
  const height = png.readUInt32BE(20) / 2;

  await showMarkdownDocument(imageUri);
  const imageHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /<img src="e2e-diagrams\.assets/,
  });
  assert.ok(
    imageHtml.includes(
      `<img src="e2e-diagrams.assets/${pngName}" alt="ログインの流れ" width="${width}" height="${height}"`,
    ),
    imageHtml,
  );
  assert.doesNotMatch(imageHtml, /accTitle/);

  const { mtimeMs } = await stat(pngPath);
  assert.equal(await exportDiagramImages(), true);
  assert.equal((await stat(pngPath)).mtimeMs, mtimeMs);

  // Another format replaces the image that the document no longer uses.
  const configuration = vscode.workspace.getConfiguration("md-hinagata");
  await configuration.update("diagramImageFormat", "svg");
  await showMarkdownDocument(imageUri);
  assert.equal(await exportDiagramImages(), true);
  const svgFiles = await listDiagramFiles(workspaceRoot);
  assert.equal(svgFiles.length, 1);
  assert.match(svgFiles[0] ?? "", /^mermaid-[0-9a-f]{16}\.svg$/);
  await configuration.update("diagramImageFormat", undefined);
}

/** Uses the document that `assertDiagramImagesAreExported` leaves. */
async function assertFullHtmlIsExported(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const documentUri = vscode.Uri.joinPath(
    workspaceFolder.uri,
    "e2e-diagrams.md",
  );
  await showMarkdownDocument(documentUri);
  assert.equal(await exportDiagramImages(), true);
  const fragment = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /<img src="e2e-diagrams\.assets/,
  });

  const targetUri = vscode.Uri.joinPath(workspaceFolder.uri, "e2e-page.html");
  assert.equal(
    await vscode.commands.executeCommand("md-hinagata.exportFullHtml", {
      targetUri: targetUri.toString(),
    }),
    true,
  );

  // The page has the same CSS and content as the copied fragment. Without a
  // heading, the title is the file name.
  const page = await readFile(targetUri.fsPath, "utf8");
  const [style, main] = fragment.split(/\n(?=<main )/);
  assert.ok(style && main, fragment);
  assert.match(
    page,
    /^<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">/,
  );
  assert.ok(
    page.endsWith(
      `<title>e2e-diagrams</title>\n${style}\n</head>\n<body>\n${main}\n</body>\n</html>\n`,
    ),
    page,
  );
}

function exportDiagramImages(): Thenable<boolean | undefined> {
  return vscode.commands.executeCommand<boolean>(
    "md-hinagata.exportDiagramImages",
  );
}

async function writeDiagramDocument(
  fileName: string,
  frontmatterLine: string,
): Promise<vscode.Uri> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");
  const uri = vscode.Uri.file(path.join(workspaceFolder.uri.fsPath, fileName));
  await writeFile(
    uri.fsPath,
    `---
hinagata:
  theme: e2e-theme
${frontmatterLine}---

Paragraph

\`\`\`mermaid
graph TD
  accTitle: ログインの流れ
  A[ログイン] -->|成功| B[Dashboard]
  A -->|失敗| C[エラー表示]
\`\`\`
`,
    "utf8",
  );
  return uri;
}

async function listDiagramFiles(workspaceRoot: string): Promise<string[]> {
  try {
    return await readdir(path.join(workspaceRoot, "e2e-diagrams.assets"));
  } catch {
    return [];
  }
}

async function assertLargePreviewUpdatePerformance(): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  const largeSampleUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, "large-preview-e2e.md"),
  );
  await writeFile(
    largeSampleUri.fsPath,
    createLargeMarkdown(E2E_PERFORMANCE_SECTION_COUNT),
    "utf8",
  );
  const document = await vscode.workspace.openTextDocument(largeSampleUri);
  await vscode.window.showTextDocument(document);
  await closePreviewTabs(PREVIEW_PANEL_TITLE);
  await vscode.window.showTextDocument(document);

  const startedAt = performance.now();
  await vscode.commands.executeCommand("md-hinagata.openPreview");
  await waitForPreviewTab(PREVIEW_PANEL_TITLE);
  const elapsedMs = performance.now() - startedAt;

  console.log(
    `md-hinagata E2E preview update: ${elapsedMs.toFixed(2)}ms for ${E2E_PERFORMANCE_SECTION_COUNT} sections`,
  );
  assert.ok(
    elapsedMs < E2E_PREVIEW_UPDATE_LIMIT_MS,
    `large preview update should complete under ${E2E_PREVIEW_UPDATE_LIMIT_MS}ms; observed ${elapsedMs.toFixed(2)}ms`,
  );

  await vscode.window.showTextDocument(document);
  const generatedHtml = await copyActiveMarkdownGeneratedHtml({
    expectedPattern: /Section 400/,
  });
  assert.match(generatedHtml, /Large benchmark document/);
  assert.match(generatedHtml, /Section 400/);
}

async function copyActiveMarkdownGeneratedHtml(options: {
  expectedPattern: RegExp;
}): Promise<string> {
  const deadline = Date.now() + 5_000;
  let lastGeneratedHtml = "";
  let lastCopied: boolean | undefined;

  while (Date.now() < deadline) {
    lastCopied = await vscode.commands.executeCommand<boolean>(
      "md-hinagata.copyGeneratedHtml",
    );
    lastGeneratedHtml = await vscode.env.clipboard.readText();

    if (
      lastCopied === true &&
      options.expectedPattern.test(lastGeneratedHtml)
    ) {
      return lastGeneratedHtml;
    }

    await delay(100);
  }

  assert.equal(lastCopied, true, "copyGeneratedHtml should report success.");
  assert.match(lastGeneratedHtml, options.expectedPattern);
  return lastGeneratedHtml;
}

async function showPlainTextDocumentBeside(fileName: string): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "E2E test workspace should be open.");

  const notesUri = vscode.Uri.file(
    path.join(workspaceFolder.uri.fsPath, fileName),
  );
  await writeFile(notesUri.fsPath, "plain text notes\n", "utf8");
  const notesDocument = await vscode.workspace.openTextDocument(notesUri);
  await vscode.window.showTextDocument(notesDocument, {
    preview: false,
    viewColumn: vscode.ViewColumn.Beside,
  });
}

async function showMarkdownDocument(
  uri: vscode.Uri,
): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument(uri);
  assert.equal(document.languageId, "markdown");
  await vscode.window.showTextDocument(document, { preview: false });
  return document;
}

async function waitForSingleVisibleMarkdownEditor(
  fsPath: string,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const markdownUris = new Set(
      vscode.window.visibleTextEditors
        .filter((editor) => editor.document.languageId === "markdown")
        .map((editor) => editor.document.uri.fsPath),
    );
    if (markdownUris.size === 1 && markdownUris.has(fsPath)) {
      return;
    }

    await delay(25);
  }

  assert.fail(
    `Markdown editor '${fsPath}' was not the only visible Markdown editor.`,
  );
}

async function closePreviewTabs(title: string): Promise<void> {
  const previewTabs = getTabs(title);
  if (previewTabs.length === 0) {
    return;
  }

  await vscode.window.tabGroups.close(previewTabs, true);
  await waitForPreviewTabsClosed(title);
}

async function waitForPreviewTab(title: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (hasTab(title)) {
      return;
    }

    await delay(25);
  }

  assert.fail(`Preview tab '${title}' was not visible.`);
}

async function waitForPreviewTabsClosed(title: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (!hasTab(title)) {
      return;
    }

    await delay(25);
  }

  assert.fail(`Preview tab '${title}' was still visible.`);
}

function hasTab(title: string): boolean {
  return getTabs(title).length > 0;
}

function getTabs(title: string): vscode.Tab[] {
  return vscode.window.tabGroups.all.flatMap((group) =>
    group.tabs.filter((tab) => tab.label === title),
  );
}

function delay(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

function isWithinDirectory(parent: string, child: string): boolean {
  const relativePath = path.relative(path.resolve(parent), path.resolve(child));
  return relativePath === "" || !relativePath.startsWith("..");
}

function createThemeSwitchMarkdown({
  themeId,
  title,
}: {
  themeId: string;
  title: string;
}): string {
  return [
    "---",
    "hinagata:",
    `  theme: ${themeId}`,
    "  output: fragment",
    "---",
    "",
    `# ${title}`,
    "",
    "This fixture verifies that packaged smoke tests follow the active Markdown file.",
    "",
  ].join("\n");
}

function createLargeMarkdown(sectionCount: number): string {
  const parts = [
    "---",
    "hinagata:",
    "  theme: default",
    "  output: fragment",
    "---",
    "",
    "# Large benchmark document",
  ];

  for (let index = 1; index <= sectionCount; index += 1) {
    parts.push(
      "",
      `## Section ${index}`,
      "",
      `Paragraph ${index} keeps **strong text**, \`inline code\`, and enough words to exercise Markdown parsing and template rendering across a larger document.`,
      "",
      "> A short quoted note that remains inside the generated fragment.",
      "",
      "- First unordered item",
      "- Second unordered item with **inline emphasis**",
      "- Third unordered item with `code`",
      "",
      "```ts",
      `const section${index} = "benchmark";`,
      `console.log(section${index});`,
      "```",
    );
  }

  return parts.join("\n");
}

function normalizeGeneratedHtml(value: string): string {
  return value.replaceAll("\r\n", "\n").trimEnd();
}
