import { describe, expect, it } from "vitest";

import {
  asCurrentDocument,
  type DiagramImageState,
  DocumentStateService,
} from "../services/documentStateService.js";
import { exportDiagramImages } from "./exportDiagramImagesCommand.js";

const URI = "file:///docs/article.md";
const PENDING = { key: "k", source: "graph TD" };

describe("exportDiagramImages", () => {
  it("opens Preview, waits for the images, and removes unused ones", async () => {
    const harness = createHarness({ format: "png", pending: [PENDING] });
    const result = harness.run();
    await Promise.resolve();
    harness.apply({
      directory: "/docs/article.assets",
      format: "png",
      pending: [],
    });

    expect(await result).toBe(true);
    expect(harness.events).toEqual([
      "clear failures",
      "open preview",
      "remove unused",
      "info: Diagram images are up to date. Removed 2 unused images.",
    ]);
  });

  it("does not open Preview when every image exists", async () => {
    const harness = createHarness({ format: "png", pending: [] });

    expect(await harness.run()).toBe(true);
    expect(harness.events).not.toContain("open preview");
  });

  it("does not report success for a document edited during the refresh", async () => {
    const harness = createHarness({ format: "png", pending: [] });

    expect(await harness.run({ editedDuringRefresh: true })).toBe(false);
    expect(harness.events).toEqual([
      "clear failures",
      "error: The Markdown document has changed. Try again.",
    ]);
  });

  it("explains how to opt in", async () => {
    const harness = createHarness(undefined);

    expect(await harness.run()).toBe(false);
    expect(harness.events.at(-1)).toContain("hinagata.diagrams: image");
  });

  it("stops waiting when the document turns images off", async () => {
    const harness = createHarness({ format: "png", pending: [PENDING] });
    const result = harness.run();
    await Promise.resolve();
    harness.apply(undefined);

    expect(await result).toBe(false);
    expect(harness.events).not.toContain("remove unused");
    expect(harness.events.at(-1)).toContain("hinagata.diagrams: image");
  });

  it("reports a transform that fails while waiting", async () => {
    const images = {
      directory: "/docs/article.assets",
      format: "png",
    } as const;
    for (const state of [undefined, { ...images, pending: [] }]) {
      const harness = createHarness({ format: "png", pending: [PENDING] });
      const result = harness.run();
      await Promise.resolve();
      harness.apply(state, true);

      expect(await result).toBe(false);
      expect(harness.events).not.toContain("remove unused");
      expect(harness.events.at(-1)).toBe(
        "error: Failed to export diagram images: WASM failed",
      );
    }
  });

  it("keeps old images when a diagram fails", async () => {
    const harness = createHarness({ format: "png", pending: [] }, [
      "Diagram 1 could not be rendered.",
    ]);

    expect(await harness.run()).toBe(false);
    expect(harness.events).not.toContain("remove unused");
    expect(harness.events.at(-1)).toContain("warning: Some diagram images");
  });

  it("does nothing in untrusted workspaces", async () => {
    const harness = createHarness({ format: "png", pending: [PENDING] });

    expect(await harness.run({ isTrusted: false })).toBe(false);
    expect(harness.events).toEqual([
      "error: Trust this workspace before exporting diagram images.",
    ]);
  });

  it("stops waiting on timeout or when the document changes", async () => {
    const timedOut = createHarness({ format: "png", pending: [PENDING] });
    expect(await timedOut.run({ timeoutMs: 1 })).toBe(false);

    const switched = createHarness({ format: "png", pending: [PENDING] });
    const result = switched.run();
    await Promise.resolve();
    switched.documentStateService.setInactive();
    expect(await result).toBe(false);
    expect(switched.events.at(-1)).toContain("were not finished");
  });
});

function createHarness(
  diagramImages: DiagramImageState | undefined,
  warnings: string[] = [],
) {
  const documentStateService = new DocumentStateService();
  documentStateService.setActiveDocument({
    languageId: "markdown",
    markdown: "",
    uri: URI,
  });
  const events: string[] = [];
  const apply = (state: DiagramImageState | undefined, failed?: true) =>
    documentStateService.applyTransformResult(
      {
        diagnostics: failed
          ? [{ message: "WASM failed", severity: "error" }]
          : [],
        failed,
        html: "",
        resolvedCssMode: "none",
        resolvedLineBreakMode: "markdown",
        resolvedThemeId: "default",
      },
      {
        diagnostics: warnings.map((message) => ({
          code: "mermaid-render-failed",
          message,
          source: "extension",
        })),
        diagramImages: state,
      },
    );
  const notify = (kind: string) => (message: string) => {
    events.push(`${kind}: ${message}`);
  };
  return {
    apply,
    documentStateService,
    events,
    run: ({
      editedDuringRefresh = false,
      ...options
    }: {
      editedDuringRefresh?: boolean;
      isTrusted?: boolean;
      timeoutMs?: number;
    } = {}) =>
      exportDiagramImages({
        diagramImageService: {
          clearFailures: () => {
            events.push("clear failures");
          },
          removeUnusedImages: async () => {
            events.push("remove unused");
            return 2;
          },
        },
        documentStateService,
        isTrusted: true,
        notifier: {
          showErrorMessage: notify("error"),
          showInformationMessage: notify("info"),
          showWarningMessage: notify("warning"),
        },
        openPreview: () => {
          events.push("open preview");
        },
        refreshDocument: async (uri) => {
          const state = apply(diagramImages);
          return asCurrentDocument(
            editedDuringRefresh
              ? documentStateService.updateMarkdown(URI, "edited")
              : state,
            uri,
          );
        },
        ...options,
      }),
  };
}
