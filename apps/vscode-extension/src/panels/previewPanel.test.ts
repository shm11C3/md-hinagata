import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  createPreviewHost,
  createPreviewPanelFixture,
} from "../../test/previewFixture.js";
import {
  type DiagramImageState,
  DocumentStateService,
} from "../services/documentStateService.js";
import type { DiagramRendererMessage } from "./previewMessages.js";
import { PREVIEW_PANEL_TITLE, PreviewPanel } from "./previewPanel.js";

describe("PreviewPanel", () => {
  it("creates a reusable webview panel with rendered placeholder HTML", () => {
    const documentStateService = new DocumentStateService();
    const panel = createPreviewPanelFixture();
    let createCount = 0;
    let disposeCount = 0;
    panel.onDidDispose(() => {
      disposeCount += 1;
    });
    const previewPanel = new PreviewPanel(documentStateService, {
      ...createPreviewHost(panel),
      createPanel: () => {
        createCount += 1;
        return panel;
      },
    });

    previewPanel.show();
    previewPanel.show();

    expect(createCount).toBe(1);
    expect(panel.revealCount).toBe(2);
    expect(panel.webview.html).toContain(PREVIEW_PANEL_TITLE);
    expect(panel.webview.html).toContain("Preview will render here.");
    expect(panel.webview.html).not.toContain('<link rel="stylesheet"');
    expect(panel.webview.html).toContain(
      'Content-Security-Policy" content="default-src',
    );

    expect(previewPanel.isVisible).toBe(true);
    previewPanel.dispose();
    expect(disposeCount).toBe(1);
    expect(previewPanel.isVisible).toBe(false);
  });

  it("rerenders visible preview content when document state changes", () => {
    const documentStateService = new DocumentStateService();
    const panel = createPreviewPanelFixture();
    const previewPanel = new PreviewPanel(
      documentStateService,
      createPreviewHost(panel),
    );

    previewPanel.show();
    documentStateService.setActiveDocument({
      languageId: "markdown",
      markdown: "# Title",
      uri: "file:///article.md",
    });
    documentStateService.applyTransformResult({
      css: ".article { color: red; }",
      diagnostics: [],
      html: [
        "<style>",
        ".article { color: red; }",
        "</style>",
        '<main class="mh-document">',
        "<h1>Title</h1>",
        '<p style="color: red;">Styled</p>',
        "</main>",
      ].join("\n"),
      resolvedCssMode: "style-tag",
      resolvedLineBreakMode: "markdown",
      resolvedThemeId: "default",
    });

    expect(panel.webview.html).toContain("<h1>Title</h1>");
    expect(panel.webview.html).toContain('<p style="color: red;">Styled</p>');
    expect(panel.webview.html).toContain(".article { color: red; }");
    expect(
      panel.webview.html.match(/\.article \{ color: red; \}/g),
    ).toHaveLength(1);
    expect(panel.webview.html).toContain("style-src-attr 'unsafe-inline'");
  });

  it("renders an active empty transform result without the placeholder", () => {
    const documentStateService = new DocumentStateService();
    const panel = createPreviewPanelFixture();
    const previewPanel = new PreviewPanel(
      documentStateService,
      createPreviewHost(panel),
    );

    previewPanel.show();
    documentStateService.setActiveDocument({
      languageId: "markdown",
      markdown: "",
      uri: "file:///article.md",
    });
    documentStateService.applyTransformResult({
      diagnostics: [],
      html: "",
      resolvedCssMode: "style-tag",
      resolvedLineBreakMode: "markdown",
      resolvedThemeId: "default",
    });

    expect(panel.webview.html).toContain("<body></body>");
    expect(panel.webview.html).not.toContain("Preview will render here.");
  });

  it("renders the basic example fragment and theme CSS in the preview webview", () => {
    const documentStateService = new DocumentStateService();
    const panel = createPreviewPanelFixture();
    const previewPanel = new PreviewPanel(
      documentStateService,
      createPreviewHost(panel),
    );
    const markdown = readBasicExampleFile("sample.md");
    const expectedHtml = readBasicExampleFile("expected.html").trimEnd();
    const themeCss = readBasicExampleFile(
      ".md-hinagata/themes/basic/styles.css",
    );

    previewPanel.show();
    documentStateService.setActiveDocument({
      languageId: "markdown",
      markdown,
      uri: "file:///examples/basic/sample.md",
    });
    documentStateService.applyTransformResult({
      css: themeCss,
      diagnostics: [],
      frontmatter: {
        output: "fragment",
        theme: "basic",
      },
      html: expectedHtml,
      resolvedCssMode: "style-tag",
      resolvedLineBreakMode: "markdown",
      resolvedThemeId: "basic",
    });

    expect(panel.webview.html).toContain(expectedHtml);
    expect(panel.webview.html).toContain(".basic-heading");
    expect(panel.webview.html).not.toContain('<main class="mh-preview">');
    expect(panel.webview.html).toContain(
      'Content-Security-Policy" content="default-src',
    );
    expect(panel.webview.html).not.toContain("Preview will render here.");
  });

  it("does not reload the webview when the rendered content is unchanged", () => {
    const { documentStateService, panel, show } = createDiagramPreview();
    show({ format: "png", pending: [] });
    const html = panel.webview.html;

    documentStateService.updateMarkdown(DOCUMENT_URI, "# Edited");

    expect(panel.webview.html).toBe(html);
  });

  it.each([
    "#fff",
    " #1b232e ",
    "white",
    "rgb(27 35 46 / 50%)",
    "var(--vscode-editor-background)",
  ])("applies the background setting %j before the theme CSS", (background) => {
    const html = renderWithBackground(background);

    const rule = `@layer md-hinagata-preview { body { background-color: ${background.trim()}; } }`;
    expect(html).toContain(rule);
    expect(html.indexOf(rule)).toBeLessThan(html.indexOf(THEME_STYLE));
  });

  it.each([
    "",
    "red; } * { display: none",
    "red</style><script>",
    "url(a;b)",
    "#12",
  ])("ignores the background setting %j", (background) => {
    expect(renderWithBackground(background)).not.toContain("background-color");
  });

  it("runs no script and grants no local files without diagram images", () => {
    const { panel, show } = createDiagramPreview();
    show(undefined);

    expect(panel.webview.options).toEqual({
      enableScripts: false,
      localResourceRoots: [],
    });
    expect(panel.webview.html).not.toMatch(/<script/i);
    expect(panel.webview.html).not.toContain("<base");
    expect(panel.webview.html).not.toContain("data:");
  });

  it("resolves diagram images from the document directory without scripts", () => {
    const { panel, show } = createDiagramPreview();
    show({ directory: "/docs/article.assets", format: "png", pending: [] });

    expect(panel.webview.options.enableScripts).toBe(false);
    expect(panel.webview.options.localResourceRoots?.map(String)).toEqual([
      "/docs/article.assets",
    ]);
    expect(panel.webview.html).toContain(
      '<base href="vscode-resource:/docs/">',
    );
    expect(panel.webview.html).toContain(":where(img) { height: auto; }");
  });

  it("allows only the bundled script while diagrams need rendering", () => {
    const { panel, show } = createDiagramPreview();
    show(
      { format: "png", pending: [PENDING_DIAGRAM] },
      "<script>alert(1)</script>",
    );

    expect(panel.webview.options.enableScripts).toBe(true);
    expect(panel.webview.options.localResourceRoots?.map(String)).toEqual([
      "/extension/dist/webview",
    ]);
    const { html } = panel.webview;
    const nonce = /script-src 'nonce-([0-9a-f]+)';/.exec(html)?.[1];
    expect(nonce).toBeDefined();
    expect(html.match(/<script[^>]*>/gi)).toEqual([
      `<script nonce="${nonce}" src="vscode-resource:/extension/dist/webview/diagram-renderer.js" defer>`,
      "<script>",
    ]);
    // The diagram source stays out of the page.
    expect(html).not.toContain(PENDING_DIAGRAM.source);
  });

  it("stores rendered diagrams, reports failures, and refreshes once", async () => {
    const events: string[] = [];
    const { panel, show } = createDiagramPreview(events);
    show({
      format: "png",
      pending: [PENDING_DIAGRAM, { ...PENDING_DIAGRAM, key: "bad" }],
    });

    panel.receiveMessage({ type: "ready" });
    const request = panel.postedMessages[0];
    expect(request).toMatchObject({
      diagrams: [PENDING_DIAGRAM, { key: "bad" }],
      format: "png",
      scale: 2,
      type: "render",
    });
    const requestId = request?.requestId ?? 0;

    const results: DiagramRendererMessage[] = [
      { data: "UE5H", key: "good", requestId, type: "rendered" },
      { data: "UE5H", key: "good", requestId, type: "rendered" },
      { data: "UE5H", key: "unknown", requestId, type: "rendered" },
      { data: "UE5H", key: "bad", requestId: requestId + 1, type: "rendered" },
      { failure: { reason: "limit" }, key: "bad", requestId, type: "failed" },
    ];
    for (const result of results) {
      panel.receiveMessage(result);
    }
    panel.receiveMessage({ requestId, type: "done" });

    await vi.waitFor(() => expect(events).toContain("refresh"));
    expect(events).toEqual([
      `store ${DOCUMENT_URI} png good UE5H`,
      "failed bad limit",
      "refresh",
    ]);
  });
});

const DOCUMENT_URI = "file:///docs/article.md";
const PENDING_DIAGRAM = { key: "good", source: "graph TD\n  A --> B" };

const THEME_STYLE = "<style>body { margin: 0; }</style>";

function renderWithBackground(background: string): string {
  const documentStateService = new DocumentStateService();
  const panel = createPreviewPanelFixture();
  const previewPanel = new PreviewPanel(documentStateService, {
    ...createPreviewHost(panel),
    getBackground: () => background,
  });
  documentStateService.setActiveDocument({
    languageId: "markdown",
    markdown: "# Title",
    uri: DOCUMENT_URI,
  });
  documentStateService.applyTransformResult({
    diagnostics: [],
    html: THEME_STYLE,
    resolvedCssMode: "style-tag",
    resolvedLineBreakMode: "markdown",
    resolvedThemeId: "default",
  });
  previewPanel.show();
  return panel.webview.html;
}

function createDiagramPreview(events: string[] = []) {
  const documentStateService = new DocumentStateService();
  const panel = createPreviewPanelFixture();
  const previewPanel = new PreviewPanel(
    documentStateService,
    createPreviewHost(panel, {
      refresh: () => {
        events.push("refresh");
      },
      reportRenderFailure: (key, { reason }) => {
        events.push(`failed ${key} ${reason}`);
      },
      storeImage: async (documentUri, format, key, data) => {
        events.push(`store ${documentUri} ${format} ${key} ${data}`);
      },
    }),
  );
  return {
    documentStateService,
    panel,
    show: (diagramImages: DiagramImageState | undefined, html = "<p>x</p>") => {
      documentStateService.setActiveDocument({
        languageId: "markdown",
        markdown: "# Title",
        uri: DOCUMENT_URI,
      });
      documentStateService.applyTransformResult(
        {
          diagnostics: [],
          html,
          resolvedCssMode: "none",
          resolvedLineBreakMode: "markdown",
          resolvedThemeId: "default",
        },
        { diagramImages },
      );
      previewPanel.show();
    },
  };
}

function readBasicExampleFile(relativePath: string): string {
  return readFileSync(
    fileURLToPath(
      new URL(`../../../../examples/basic/${relativePath}`, import.meta.url),
    ),
    "utf8",
  );
}
