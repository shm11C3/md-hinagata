import { describe, expect, it, vi } from "vitest";

import type { ThemeValidation } from "../services/themeValidationService.js";
import {
  type ValidateThemeOptions,
  validateTheme,
} from "./validateThemeCommand.js";

const URI = "file:///docs/article.md";
const PROBLEM = { message: "Problem.", source: "theme" } as const;

describe("validateTheme", () => {
  it("confirms a theme without problems", async () => {
    const { messages, options } = createOptions();

    await expect(validateTheme(options)).resolves.toBe(true);

    expect(messages).toEqual(["info:Theme 'custom' has no problems."]);
    // Results of an earlier run are replaced.
    expect(options.showThemeProblems).toHaveBeenCalledOnce();
  });

  it.each([
    [[PROBLEM], "warning:Bundled theme 'custom' has 1 problem."],
    [[PROBLEM, PROBLEM], "warning:Bundled theme 'custom' has 2 problems."],
  ])("counts problems and offers to show them", async (diagnostics, text) => {
    const { messages, options } = createOptions({
      diagnostics,
      source: "bundled",
    });

    await expect(validateTheme(options)).resolves.toBe(false);

    expect(messages).toEqual([text]);
    await vi.waitFor(() => expect(options.openProblems).toHaveBeenCalled());
  });

  it.each([
    [true, "error:Theme 'custom' was not found."],
    [
      false,
      "error:Theme 'custom' was not found. Themes in the workspace are ignored until you trust it.",
    ],
  ])("reports a missing theme (trusted: %s)", async (isTrusted, text) => {
    const { messages, options } = createOptions({ source: undefined });

    await expect(validateTheme({ ...options, isTrusted })).resolves.toBe(false);

    expect(messages).toEqual([text]);
  });

  it.each([
    { refreshDocument: async () => undefined },
    { showThemeProblems: () => false },
  ])("does not confirm a theme of a changed document", async (overrides) => {
    const { messages, options } = createOptions();

    await expect(validateTheme({ ...options, ...overrides })).resolves.toBe(
      false,
    );

    expect(messages).toEqual([
      "error:The Markdown document has changed. Try again.",
    ]);
  });

  it("does not check another theme when the frontmatter is invalid", async () => {
    const { messages, options } = createOptions();
    const diagnostics = [{ code: "invalid-frontmatter" }];

    await expect(
      validateTheme({
        ...options,
        refreshDocument: async () => ({ diagnostics }) as never,
      }),
    ).resolves.toBe(false);

    expect(messages).toEqual([
      "error:The frontmatter of the document is invalid, so its theme is unknown.",
    ]);
  });

  it("checks the current theme again after a change during the check", async () => {
    const { messages, options } = createOptions();
    let theme = "old";
    const valid = await options.themeValidationService.validateTheme();
    const check = vi.fn(async (state: { frontmatter?: { theme?: string } }) => {
      theme = "new";
      return { ...valid, themeId: state.frontmatter?.theme ?? "" };
    });

    await validateTheme({
      ...options,
      getRevision: () => theme,
      refreshDocument: async () =>
        ({ diagnostics: [], frontmatter: { theme } }) as never,
      themeValidationService: { validateTheme: check },
    });

    expect(check).toHaveBeenCalledTimes(2);
    expect(messages).toEqual(["info:Theme 'new' has no problems."]);
  });

  it("does not confirm a theme that could not be checked", async () => {
    const { messages, options } = createOptions();

    await expect(
      validateTheme({
        ...options,
        themeValidationService: {
          validateTheme: async () => {
            throw new Error("No WASM.");
          },
        },
      }),
    ).resolves.toBe(false);

    expect(messages).toEqual(["error:Failed to validate the theme: No WASM."]);
  });
});

function createOptions(validation: Partial<ThemeValidation> = {}) {
  const messages: string[] = [];
  const options = {
    documentUri: URI,
    getRevision: () => "0",
    isTrusted: true,
    notifier: {
      showErrorMessage: (message) => messages.push(`error:${message}`),
      showInformationMessage: (message) => messages.push(`info:${message}`),
      showWarningMessage: async (message, action) => {
        messages.push(`warning:${message}`);
        return action;
      },
    },
    openProblems: vi.fn(),
    refreshDocument: async (uri) => ({ diagnostics: [], uri }) as never,
    showThemeProblems: vi.fn(() => true),
    themeValidationService: {
      validateTheme: async () => ({
        diagnostics: [],
        manifestPath: "/theme/theme.json",
        source: "workspace" as const,
        themeId: "custom",
        ...validation,
      }),
    },
  } satisfies ValidateThemeOptions;
  return { messages, options };
}
