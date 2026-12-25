import { describe, expect, it } from "vitest";

import {
  createMermaidFailure,
  renderMermaidDiagram,
} from "./mermaidDiagram.js";

describe("mermaid diagrams", () => {
  it("renders a standalone SVG with a fixed size and a background", async () => {
    const { height, svg, width } = await renderMermaidDiagram(
      "mermaid-test",
      "graph TD\n  A[日本語] --> B",
    );

    const root = /^<svg[^>]*>/.exec(svg)?.[0];
    expect(root).toContain(
      ` width="${width}" height="${height}" style="background-color:white"`,
    );
    expect(root?.match(/ (?:width|height|style)=/g)).toHaveLength(3);
    expect(svg).toContain("日本語");
    // HTML labels would taint the canvas, and CSS variables need a stylesheet.
    expect(svg).not.toContain("foreignObject");
    expect(svg).not.toContain("var(--");
  });

  it.each([
    ["init directive", '%%{init: {"securityLevel": "loose"}}%%\n'],
    ["front matter", "---\nconfig:\n  securityLevel: loose\n---\n"],
  ])("ignores a security level from the %s", async (_name, prefix) => {
    const { svg } = await renderMermaidDiagram(
      "mermaid-test",
      `${prefix}graph TD\n  A["<img src=x onerror=alert(1)>"] --> B\n  click A href "javascript:alert(1)"\n  click B call alert(1)`,
    );

    expect(svg).not.toMatch(/<img|<script|javascript:| on\w+=/i);
  });

  it.each([
    ["graph TD\n  SECRET-->", { line: 2, reason: "syntax" }],
    ["SECRET", { reason: "unsupported-diagram" }],
  ])(
    "reports the kind of an error without the source",
    async (source, failure) => {
      const error = await renderMermaidDiagram("mermaid-test", source).catch(
        (reason: unknown) => reason,
      );

      expect(createMermaidFailure(error)).toEqual(failure);
    },
  );
});
