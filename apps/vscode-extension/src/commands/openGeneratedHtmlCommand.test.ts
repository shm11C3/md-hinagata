import { describe, expect, it, vi } from "vitest";

import { openGeneratedHtml } from "./openGeneratedHtmlCommand.js";

describe("openGeneratedHtml", () => {
  it.each([
    ["shows the refreshed document", async () => ({}) as never, true, []],
    [
      "reports a changed document",
      async () => undefined,
      false,
      ["The Markdown document has changed. Try again."],
    ],
    [
      "reports a failed transform",
      async () => {
        throw new Error("Broken.");
      },
      false,
      ["Failed to open generated HTML: Broken."],
    ],
  ])("%s", async (_case, refreshDocument, isShown, messages) => {
    const showErrorMessage = vi.fn();
    const showGeneratedHtml = vi.fn(async () => undefined);

    expect(
      await openGeneratedHtml({
        documentUri: "file:///article.md",
        notifier: { showErrorMessage },
        refreshDocument,
        showGeneratedHtml,
      }),
    ).toBe(isShown);
    expect(showGeneratedHtml).toHaveBeenCalledTimes(isShown ? 1 : 0);
    expect(showErrorMessage.mock.calls.flat()).toEqual(messages);
  });
});
