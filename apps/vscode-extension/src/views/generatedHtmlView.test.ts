import { describe, expect, it, vi } from "vitest";

import { DocumentStateService } from "../services/documentStateService.js";
import { GeneratedHtmlView } from "./generatedHtmlView.js";

describe("GeneratedHtmlView", () => {
  it("follows the current document without showing unfinished states", () => {
    const service = new DocumentStateService();
    const onChange = vi.fn();
    const view = new GeneratedHtmlView(service, onChange);
    const open = (uri: string) =>
      service.setActiveDocument({ languageId: "markdown", markdown: "", uri });
    const transform = (html: string) =>
      service.applyTransformResult({
        diagnostics: [],
        html,
        resolvedCssMode: "style-tag",
        resolvedLineBreakMode: "markdown",
        resolvedThemeId: "default",
      });

    open("file:///a.md");
    expect(onChange).not.toHaveBeenCalled();
    transform("<p>a</p>");
    expect(view.provideTextDocumentContent()).toBe("<p>a</p>");
    expect(onChange).toHaveBeenCalledTimes(1);

    service.updateMarkdown("file:///a.md", "a");
    transform("<p>a</p>");
    open("file:///b.md");
    expect(view.provideTextDocumentContent()).toBe("<p>a</p>");
    expect(onChange).toHaveBeenCalledTimes(1);

    transform("<p>b</p>");
    expect(view.provideTextDocumentContent()).toBe("<p>b</p>");
    expect(onChange).toHaveBeenCalledTimes(2);

    service.setInactive();
    expect(view.provideTextDocumentContent()).toBe("");
    expect(onChange).toHaveBeenCalledTimes(3);

    view.dispose();
    open("file:///a.md");
    transform("<p>a</p>");
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});
