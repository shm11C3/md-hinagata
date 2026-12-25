import { link, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import type { FullDocumentResult } from "../services/documentTransformService.js";
import {
  type ExportFullHtmlOptions,
  exportFullHtml,
} from "./exportFullHtmlCommand.js";

const URI = "file:///docs/%E8%A8%98%E4%BA%8B.v2.md";
const TARGET = "file:///docs/page.html";
const EXPORTED = "Full HTML exported.";

describe("exportFullHtml", () => {
  it("suggests a name next to the document and writes the page", async () => {
    const harness = createHarness({ html: "<html>", diagramMessages: [] });

    expect(await harness.run()).toBe(true);
    expect(harness.events).toEqual([
      "pick: /docs/記事.v2.html",
      `transform: ${URI} 記事.v2`,
      `write: ${TARGET} <html>`,
      `info: ${EXPORTED}`,
    ]);
  });

  it("suggests no location for untitled documents", async () => {
    const harness = createHarness({ html: "<html>", diagramMessages: [] });

    expect(await harness.run({ documentUri: "untitled:Untitled-1" })).toBe(
      true,
    );
    expect(harness.events.slice(0, 2)).toEqual([
      "pick: undefined",
      "transform: untitled:Untitled-1 Untitled-1",
    ]);
  });

  it("does nothing in untrusted workspaces or on cancel", async () => {
    const untrusted = createHarness({ html: "", diagramMessages: [] });
    expect(await untrusted.run({ isTrusted: false })).toBe(false);
    expect(untrusted.events).toEqual([
      "error: Trust this workspace before exporting HTML.",
    ]);

    const cancelled = createHarness({ html: "", diagramMessages: [] });
    expect(await cancelled.run({ pickTarget: async () => undefined })).toBe(
      false,
    );
    expect(cancelled.events).toEqual([]);
  });

  it("never overwrites the Markdown document", async () => {
    const harness = createHarness({ html: "<html>", diagramMessages: [] });

    expect(await harness.run({ pickTarget: async () => URI })).toBe(false);
    expect(harness.events).toEqual([
      "error: Choose another file. The Markdown document would be overwritten.",
    ]);
  });

  it.each([
    ["symbolic", symlink],
    ["hard", link],
  ])(
    "never overwrites the Markdown document through a %s link",
    async (_kind, createLink) => {
      const directory = await mkdtemp(path.join(tmpdir(), "md-hinagata-html-"));
      try {
        const documentPath = path.join(directory, "article.md");
        const linkPath = path.join(directory, "article.html");
        const otherPath = path.join(directory, "other.html");
        await writeFile(documentPath, "# Title");
        await writeFile(otherPath, "old page");
        await createLink(documentPath, linkPath);
        const documentUri = pathToFileURL(documentPath).href;
        const harness = createHarness({
          html: "<html>",
          diagramMessages: [],
        });

        const exportTo = (targetPath: string) =>
          harness.run({
            documentUri,
            pickTarget: async () => pathToFileURL(targetPath).href,
          });
        expect(await exportTo(linkPath)).toBe(false);
        expect(harness.events.join()).not.toContain("write:");
        expect(await exportTo(otherPath)).toBe(true);
      } finally {
        await rm(directory, { force: true, recursive: true });
      }
    },
  );

  it("writes nothing when the document is no longer current", async () => {
    const harness = createHarness(undefined);

    expect(await harness.run()).toBe(false);
    expect(harness.events.at(-1)).toContain("error: The Markdown document");
    expect(harness.events.join()).not.toContain("write:");
  });

  it("reports write errors", async () => {
    const harness = createHarness({ html: "<html>", diagramMessages: [] });

    expect(
      await harness.run({
        writeFile: async () => {
          throw new Error("disk full");
        },
      }),
    ).toBe(false);
    expect(harness.events.at(-1)).toBe(
      "error: Failed to export full HTML: disk full",
    );
  });

  it("warns about diagrams without images", async () => {
    const harness = createHarness({
      diagramMessages: ["mermaid-render-failed: Diagram 1 failed."],
      html: "<html>",
    });

    expect(await harness.run()).toBe(true);
    expect(harness.events.at(-1)).toBe(
      `warning: ${EXPORTED} Some diagrams are shown as source. mermaid-render-failed: Diagram 1 failed.`,
    );
  });

  it.each([
    ['<img src="article.assets/a.png">', "/other/page.html", true],
    ['<a href="../guide.html">', "/other/page.html", true],
    ["<img src='logo.png'>", "/other/page.html", true],
    ['<a class="link"\n  href = "guide.html">', "/other/page.html", true],
    ["<a href=guide.html>", "/other/page.html", true],
    ["<a href='#title'><a href=''><a href=>", "/other/page.html", false],
    ["<a href = 'https://example.com'>", "/other/page.html", false],
    ["<p>Set href=guide.html in the link.</p>", "/other/page.html", false],
    ['<img src="article.assets/a.png">', "/docs/page.html", false],
    ['<a href="https://example.com">', "/other/page.html", false],
    ['<a href="mailto:a@example.com">', "/other/page.html", false],
    ['<a href="#title"><a href="/root"><a href="">', "/other/page.html", false],
  ])("checks relative references: %s in %s", async (html, target, warns) => {
    const harness = createHarness({ html, diagramMessages: [] });

    await harness.run({ pickTarget: async () => `file://${target}` });
    expect(harness.events.at(-1)?.startsWith("warning:")).toBe(warns);
  });

  it.each([
    ["vscode-vfs://host/docs/page.html", false],
    ["vscode-vfs://host/other/page.html", true],
  ])("compares directories of remote documents: %s", async (target, warns) => {
    const harness = createHarness({
      diagramMessages: [],
      html: '<img src="a.png">',
    });

    await harness.run({
      documentUri: "vscode-vfs://host/docs/article.md",
      pickTarget: async () => target,
    });
    expect(harness.events.at(-1)?.startsWith("warning:")).toBe(warns);
  });
});

function createHarness(result: FullDocumentResult | undefined) {
  const events: string[] = [];
  const notify = (kind: string) => (message: string) => {
    events.push(`${kind}: ${message}`);
  };
  return {
    events,
    run: (options: Partial<ExportFullHtmlOptions> = {}) =>
      exportFullHtml({
        documentTransformService: {
          transformFullDocument: async (uri, fallbackTitle) => {
            events.push(`transform: ${uri} ${fallbackTitle}`);
            return result;
          },
        },
        documentUri: URI,
        isTrusted: true,
        notifier: {
          showErrorMessage: notify("error"),
          showInformationMessage: notify("info"),
          showWarningMessage: notify("warning"),
        },
        pickTarget: async (defaultPath) => {
          events.push(`pick: ${defaultPath}`);
          return TARGET;
        },
        writeFile: async (targetUri, content) => {
          events.push(`write: ${targetUri} ${content}`);
        },
        ...options,
      }),
  };
}
