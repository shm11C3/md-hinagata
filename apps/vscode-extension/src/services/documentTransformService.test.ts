import { beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentStateService } from "./documentStateService.js";
import { DocumentTransformService } from "./documentTransformService.js";

interface Diagnostic {
  source: string;
  message: string;
}

function resolution(
  themeId: string,
  diagnostics: Diagnostic[] = [],
  files: string[] = [],
) {
  return {
    theme: { themePackage: { id: themeId }, files },
    diagnostics,
  };
}

function activeState(markdown: string, uri = "file:///doc.md") {
  return { status: "active", uri, markdown };
}

function createHarness(options: {
  states: unknown[];
  resolutions: Record<string, ReturnType<typeof resolution>>;
  transformResults: unknown[];
  diagramImageService?: { resolve: unknown };
}) {
  const getState = vi.fn();
  for (const state of options.states) {
    getState.mockReturnValueOnce(state);
  }
  getState.mockReturnValue(options.states[options.states.length - 1]);

  const applyTransformResult = vi.fn((result, meta) => ({
    status: "active",
    result,
    meta,
  }));

  const documentStateService = {
    getState,
    applyTransformResult,
  };

  const resolveTheme = vi.fn(async (themeId: string) => {
    const value = options.resolutions[themeId];
    return value ?? { theme: undefined, diagnostics: [] };
  });
  const themeResolver = { resolveTheme };

  const transform = vi.fn();
  for (const result of options.transformResults) {
    transform.mockResolvedValueOnce(result);
  }
  const transformService = { transform };

  const workspaceTrustService = { isTrusted: true };

  const service = new DocumentTransformService(
    documentStateService as never,
    themeResolver as never,
    transformService as never,
    workspaceTrustService as never,
    options.diagramImageService as never,
  );

  return {
    service,
    getState,
    applyTransformResult,
    resolveTheme,
    transform,
  };
}

describe("DocumentTransformService.refreshActiveDocument", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the current state without transforming when no document is active", async () => {
    const idle = { status: "idle" };
    const harness = createHarness({
      states: [idle],
      resolutions: {},
      transformResults: [],
    });

    await harness.service.refreshActiveDocument();

    expect(harness.transform).not.toHaveBeenCalled();
    expect(harness.applyTransformResult).not.toHaveBeenCalled();
  });

  it("resolves the default theme and applies the transform result", async () => {
    const state = activeState("# Title");
    const harness = createHarness({
      states: [state, state, state],
      resolutions: { default: resolution("default", [], ["styles.css"]) },
      transformResults: [
        { resolvedThemeId: "default", frontmatter: {}, html: "<h1></h1>" },
      ],
    });

    await harness.service.refreshActiveDocument();

    expect(harness.resolveTheme).toHaveBeenCalledWith(
      "default",
      expect.objectContaining({ isWorkspaceTrusted: true }),
    );
    expect(harness.transform).toHaveBeenCalledTimes(1);
    expect(harness.applyTransformResult).toHaveBeenCalledTimes(1);
    const [, meta] = harness.applyTransformResult.mock.calls[0];
    expect(meta.expectedUri).toBe("file:///doc.md");
    expect(meta.themeFiles).toEqual(["styles.css"]);
  });

  it("re-resolves and re-transforms when frontmatter requests another theme", async () => {
    const state = activeState("# Title");
    const harness = createHarness({
      states: [state, state, state],
      resolutions: {
        default: resolution("default"),
        basic: resolution("basic", [], ["basic.css"]),
      },
      transformResults: [
        { resolvedThemeId: "default", frontmatter: { theme: "basic" } },
        { resolvedThemeId: "basic", frontmatter: { theme: "basic" } },
      ],
    });

    await harness.service.refreshActiveDocument();

    expect(harness.resolveTheme).toHaveBeenCalledWith(
      "basic",
      expect.objectContaining({ isWorkspaceTrusted: true }),
    );
    expect(harness.transform).toHaveBeenCalledTimes(2);
    const [, meta] = harness.applyTransformResult.mock.calls[0];
    expect(meta.themeFiles).toEqual(["basic.css"]);
  });

  it("deduplicates diagnostics across resolved themes", async () => {
    const state = activeState("# Title");
    const shared: Diagnostic = { source: "theme", message: "duplicate" };
    const inFile = (file: string) => ({ ...shared, file, message: "in file" });
    const harness = createHarness({
      states: [state, state, state],
      resolutions: {
        default: resolution("default", [shared, inFile("/default")]),
        basic: resolution("basic", [
          shared,
          inFile("/basic"),
          { source: "css", message: "x" },
        ]),
      },
      transformResults: [
        { resolvedThemeId: "default", frontmatter: { theme: "basic" } },
        { resolvedThemeId: "basic", frontmatter: { theme: "basic" } },
      ],
    });

    await harness.service.refreshActiveDocument();

    const [, meta] = harness.applyTransformResult.mock.calls[0];
    const diagnostics = meta.diagnostics as Diagnostic[];
    // The same message in another file is another problem.
    expect(diagnostics).toHaveLength(4);
    expect(
      diagnostics.filter((entry) => entry.message === "duplicate"),
    ).toHaveLength(1);
  });

  it("discards the stale result when a newer refresh supersedes it", async () => {
    const state = activeState("# Title");
    const harness = createHarness({
      states: [state],
      resolutions: { default: resolution("default") },
      transformResults: [],
    });
    // Every resolve/transform settles asynchronously so the two refreshes
    // interleave: the second bumps the refresh sequence before the first
    // reaches its sequence guard.
    harness.resolveTheme.mockResolvedValue(resolution("default"));
    harness.transform.mockResolvedValue({
      resolvedThemeId: "default",
      frontmatter: {},
    });

    await Promise.all([
      harness.service.refreshActiveDocument(),
      harness.service.refreshActiveDocument(),
    ]);

    // Only the winning refresh applies its transform result.
    expect(harness.applyTransformResult).toHaveBeenCalledTimes(1);
  });

  it("transforms again with the diagram images that exist", async () => {
    const state = activeState("# Title");
    const diagrams = [{ index: 0, source: "graph TD" }];
    const images = [{ ...diagrams[0], src: "doc.assets/mermaid-1.png" }];
    const pending = [{ key: "k", source: "graph LR" }];
    const info = { message: "mermaid-not-rendered", source: "extension" };
    const result = { resolvedDiagramMode: "image", resolvedThemeId: "default" };
    const resolve = vi.fn(async () => ({
      diagnostics: [info],
      directory: "/doc.assets",
      format: "png",
      images,
      pending,
    }));
    const harness = createHarness({
      states: [state],
      resolutions: { default: resolution("default") },
      transformResults: [
        { ...result, diagrams, html: "source" },
        { ...result, diagrams, html: "image" },
      ],
      diagramImageService: { resolve },
    });

    await harness.service.refreshActiveDocument();

    expect(resolve).toHaveBeenCalledWith("file:///doc.md", diagrams);
    expect(harness.transform).toHaveBeenCalledTimes(2);
    expect(harness.transform.mock.calls[0]?.[0]).not.toHaveProperty(
      "diagramImages",
    );
    expect(harness.transform.mock.calls[1]?.[0]).toMatchObject({
      diagramImages: images,
    });
    const [applied, meta] = harness.applyTransformResult.mock.calls[0];
    expect(applied.html).toBe("image");
    expect(meta.diagnostics).toContainEqual(info);
    expect(meta.diagramImages).toMatchObject({
      directory: "/doc.assets",
      pending,
    });
  });

  it("does not touch diagram images for documents that do not opt in", async () => {
    const state = activeState("# Title");
    const resolve = vi.fn();
    const harness = createHarness({
      states: [state],
      resolutions: { default: resolution("default") },
      transformResults: [
        { resolvedDiagramMode: "source", resolvedThemeId: "default" },
      ],
      diagramImageService: { resolve },
    });

    await harness.service.refreshActiveDocument();

    expect(resolve).not.toHaveBeenCalled();
    expect(harness.transform).toHaveBeenCalledTimes(1);
    const [, meta] = harness.applyTransformResult.mock.calls[0];
    expect(meta.diagramImages).toBeUndefined();
  });
});

describe("DocumentTransformService.transformFullDocument", () => {
  const URI = "file:///doc.md";
  const fragment = {
    diagnostics: [],
    diagrams: [
      { index: 0, source: "A" },
      { index: 1, source: "B" },
    ],
    frontmatter: { theme: "custom" },
    html: "<p></p>",
    resolvedDiagramMode: "image",
    resolvedThemeId: "custom",
  };
  const images = [{ index: 0, source: "A", src: "doc.assets/a.png" }];

  function createDocumentHarness(page: unknown, transformResults: unknown[]) {
    const stateService = new DocumentStateService();
    stateService.setActiveDocument({
      languageId: "markdown",
      markdown: "# Title",
      uri: URI,
    });
    const transform = vi.fn();
    for (const result of [...transformResults, page]) {
      transform.mockResolvedValueOnce(result);
    }
    const service = new DocumentTransformService(
      stateService,
      { resolveTheme: async (id: string) => resolution(id) } as never,
      { transform },
      { isTrusted: true } as never,
      {
        resolve: async () => ({
          diagnostics: [
            {
              code: "mermaid-render-failed",
              message: "Diagram 2 failed.",
              severity: "warning",
              source: "extension",
            },
          ],
          format: "png",
          images,
          // A diagram that failed is not pending.
          pending: [],
        }),
      } as never,
    );
    return { service, stateService, transform };
  }

  it("uses the theme and images of the current document", async () => {
    const { service, stateService, transform } = createDocumentHarness(
      { diagnostics: [], html: "<!DOCTYPE html>" },
      [fragment, fragment, fragment],
    );

    expect(await service.transformFullDocument(URI, "doc")).toEqual({
      diagramMessages: ["mermaid-render-failed: Diagram 2 failed."],
      html: "<!DOCTYPE html>",
    });
    expect(transform).toHaveBeenLastCalledWith({
      defaultThemeId: "default",
      diagramImages: images,
      markdown: "# Title",
      options: { allowRawHtml: false, fullDocument: { fallbackTitle: "doc" } },
      themes: [{ id: "custom" }, { id: "default" }],
    });
    // Preview and Copy keep the fragment.
    expect(stateService.getState().generatedHtml).toBe("<p></p>");
  });

  it("returns nothing for a document that is not current", async () => {
    const { service } = createDocumentHarness(undefined, [
      fragment,
      fragment,
      fragment,
    ]);

    expect(
      await service.transformFullDocument("file:///other.md", "other"),
    ).toBeUndefined();
  });

  it("returns nothing when the document is edited during the refresh", async () => {
    const { service, stateService, transform } = createDocumentHarness(
      undefined,
      [],
    );
    transform.mockReset();
    transform.mockResolvedValue(fragment);
    // An earlier refresh leaves a result that must not be exported.
    await service.refreshActiveDocument();
    transform.mockImplementation(async () => {
      stateService.updateMarkdown(URI, "# Edited");
      return fragment;
    });

    expect(await service.transformFullDocument(URI, "doc")).toBeUndefined();
  });

  it("refreshDocument returns only results of the current version", async () => {
    const { service, stateService, transform } = createDocumentHarness(
      undefined,
      [],
    );
    transform.mockReset();
    transform.mockResolvedValue(fragment);
    expect(await service.refreshDocument(URI)).toMatchObject({
      generatedHtml: "<p></p>",
      markdown: "# Title",
    });
    expect(await service.refreshDocument("file:///other.md")).toBeUndefined();

    transform.mockImplementation(async () => {
      stateService.updateMarkdown(URI, "# Edited");
      return fragment;
    });
    expect(await service.refreshDocument(URI)).toBeUndefined();
  });

  it("refreshDocument waits for a newer refresh of the same text", async () => {
    const { service, transform } = createDocumentHarness(undefined, []);
    transform.mockReset();
    transform.mockResolvedValue(fragment);

    const result = service.refreshDocument(URI);
    void service.refreshActiveDocument();

    expect(await result).toMatchObject({ generatedHtml: "<p></p>" });
  });

  it("refreshDocument accepts empty html", async () => {
    const { service } = createDocumentHarness(undefined, [
      { diagnostics: [], html: "", resolvedThemeId: "default" },
    ]);

    expect(await service.refreshDocument(URI)).toMatchObject({
      generatedHtml: "",
    });
  });

  it("refreshDocument rejects when the transform fails", async () => {
    const { service } = createDocumentHarness(undefined, [
      {
        diagnostics: [{ message: "WASM failed" }],
        failed: true,
        html: "",
        resolvedThemeId: "default",
      },
    ]);

    await expect(service.refreshDocument(URI)).rejects.toThrow("WASM failed");
  });

  it("does not fall back to another theme when the refresh fails", async () => {
    const { service, transform } = createDocumentHarness(
      { diagnostics: [], html: "<!DOCTYPE html>" },
      [
        {
          diagnostics: [{ message: "WASM failed" }],
          failed: true,
          html: "",
          resolvedThemeId: "default",
        },
      ],
    );

    await expect(service.transformFullDocument(URI, "doc")).rejects.toThrow(
      "WASM failed",
    );
    expect(transform).toHaveBeenCalledTimes(1);
  });

  it("reports a failed transform", async () => {
    const { service } = createDocumentHarness(
      { diagnostics: [{ message: "WASM failed" }], failed: true, html: "" },
      [fragment, fragment, fragment],
    );

    await expect(service.transformFullDocument(URI, "doc")).rejects.toThrow(
      "WASM failed",
    );
  });
});
