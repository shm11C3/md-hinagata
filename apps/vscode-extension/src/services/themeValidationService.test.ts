import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeResolver } from "./themeResolver.js";
import { ThemeValidationService } from "./themeValidationService.js";
import type { ThemePackage, TransformDiagnostic } from "./transformService.js";
import { WorkspaceTrustService } from "./workspaceTrustService.js";

describe("ThemeValidationService", () => {
  let root: string;
  let themeRoot: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "md-hinagata-validation-"));
    themeRoot = path.join(root, ".md-hinagata/themes/custom");
    await mkdir(path.join(themeRoot, "templates"), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  const validate = async (
    options: {
      diagnostics?: TransformDiagnostic[];
      isTrusted?: boolean;
      theme?: string;
    } = {},
  ) => {
    const validateTheme = vi.fn(
      async (_theme: ThemePackage) => options.diagnostics ?? [],
    );
    const service = new ThemeValidationService(
      new ThemeResolver({ fsPath: path.join(root, "extension") }),
      { validateTheme },
      new WorkspaceTrustService(() => options.isTrusted ?? true),
    );
    const validation = await service.validateTheme({
      frontmatter: { theme: options.theme ?? "custom" },
      uri: pathToFileURL(path.join(root, "article.md")).toString(),
    });
    return { validateTheme, validation };
  };

  it("reports every problem of an unusable theme in one run", async () => {
    const manifestPath = path.join(themeRoot, "theme.json");
    const templatePath = path.join(themeRoot, "templates/h1.hinagata");
    await writeFile(templatePath, "{{titel}}", "utf8");
    await writeFile(
      manifestPath,
      JSON.stringify({
        entryCss: "missing.css",
        id: "other",
        name: "",
        templates: {
          h1: "templates/h1.hinagata",
          h2: 2,
          h3: "",
          h4: "templates/p.hinagata",
          h8: "",
          h7: "templates/h1.hinagata",
          li: "../../outside.hinagata",
          p: "templates/p.hinagata",
        },
      }),
      "utf8",
    );
    const range = { endColumn: 10, endLine: 1, startColumn: 1, startLine: 1 };

    const { validateTheme, validation } = await validate({
      diagnostics: [
        {
          code: "template-render-error",
          file: "templates/h1.hinagata",
          message: "Unknown value.",
          range,
          severity: "error",
          source: "template",
        },
        {
          code: "unknown-template-key",
          message: "Unknown key.",
          severity: "warning",
          source: "theme",
        },
      ],
    });

    expect(validation).toMatchObject({
      manifestPath,
      source: "workspace",
      themeId: "custom",
    });
    const messages = validation.diagnostics
      .filter(({ file }) => file === manifestPath)
      .map(({ message }) => message);
    expect(messages).toEqual([
      expect.stringContaining("templates.h2 must be"),
      expect.stringContaining("templates.h3 must be"),
      expect.stringContaining("templates.h8 must be"),
      expect.stringContaining("name must be"),
      expect.stringContaining("version must be"),
      expect.stringContaining("has manifest id 'other'"),
      expect.stringContaining("missing stylesheet 'missing.css'"),
      expect.stringContaining("missing template 'templates/p.hinagata'"),
      expect.stringContaining("escapes the theme directory"),
      "Unknown key.",
    ]);
    expect(validation.diagnostics).toContainEqual({
      code: "template-render-error",
      file: templatePath,
      message: "Unknown value.",
      range,
      severity: "error",
      source: "transform",
    });
    const theme = validateTheme.mock.calls[0]?.[0];
    expect(theme?.templates).toEqual({ h1: "{{titel}}", h7: "{{titel}}" });
    expect(Object.keys(theme?.manifest?.templates ?? {})).toEqual([
      "h1",
      "h2",
      "h3",
      "h4",
      "h8",
      "h7",
      "li",
      "p",
    ]);
  });

  it.each([
    ["custom", "workspace"],
    ["", "bundled"],
  ])("checks the theme that '%s' selects", async (theme, source) => {
    const manifest = (id: string) =>
      JSON.stringify({
        entryCss: "s.css",
        id,
        name: id,
        templates: {},
        version: "1",
      });
    const bundledRoot = path.join(root, "extension/themes");
    for (const [directory, id] of [
      [themeRoot, "custom"],
      [path.join(bundledRoot, "custom"), "custom"],
      [path.join(bundledRoot, "default"), "default"],
    ] as const) {
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, "theme.json"), manifest(id));
      await writeFile(path.join(directory, "s.css"), "");
    }

    const { validation } = await validate({ theme });

    expect(validation).toMatchObject({
      diagnostics: [],
      source,
      themeId: theme || "default",
    });
  });

  it("reports a manifest that is not JSON", async () => {
    await writeFile(path.join(themeRoot, "theme.json"), "{", "utf8");

    const { validateTheme, validation } = await validate();

    expect(validation.diagnostics).toHaveLength(1);
    expect(validateTheme).not.toHaveBeenCalled();
  });

  it("does not read workspace themes in untrusted workspaces", async () => {
    await writeFile(path.join(themeRoot, "theme.json"), "{", "utf8");

    const { validation } = await validate({ isTrusted: false });

    expect(validation).toEqual({
      diagnostics: [],
      manifestPath: undefined,
      source: undefined,
      themeId: "custom",
    });
  });

  it.each(["unknown", "../custom"])("does not find %s", async (theme) => {
    const { validation } = await validate({ theme });

    expect(validation).toMatchObject({ source: undefined, themeId: theme });
  });
});
