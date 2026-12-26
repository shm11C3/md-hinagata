import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ThemeResolver } from "./themeResolver.js";

describe("ThemeResolver", () => {
  let testRoot: string;
  let extensionRoot: string;
  let workspaceRoot: string;
  let bundledThemeRoot: string;

  beforeEach(async () => {
    testRoot = await mkdtemp(path.join(tmpdir(), "md-hinagata-theme-"));
    extensionRoot = path.join(testRoot, "extension");
    workspaceRoot = path.join(testRoot, "workspace");
    bundledThemeRoot = path.join(extensionRoot, "themes");
    await mkdir(extensionRoot, { recursive: true });
    await mkdir(workspaceRoot, { recursive: true });
  });

  afterEach(async () => {
    await rm(testRoot, { force: true, recursive: true });
  });

  it("loads a bundled theme package from theme.json, CSS, and templates", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      css: ".default {}",
      templates: {
        h1: "<h1>{{text}}</h1>",
        p: "<p>{{{inner_html}}}</p>",
      },
    });
    const resolver = new ThemeResolver({ fsPath: extensionRoot });

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: true,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.theme?.source).toBe("bundled");
    expect(result.theme?.themePackage).toMatchObject({
      css: ".default {}",
      id: "default",
      name: "Default",
      source: "bundled",
      templates: {
        h1: "<h1>{{text}}</h1>",
        p: "<p>{{{inner_html}}}</p>",
      },
      version: "0.1.0",
    });
    expect(result.theme?.files.map((file) => file.label)).toEqual([
      "theme.json",
      "styles.css",
      "h1.hinagata",
      "p.hinagata",
    ]);
  });

  it("prefers the repository themes to a packaged copy in development", async () => {
    const repository = path.join(extensionRoot, "repository");
    const packageRoot = path.join(repository, "apps", "vscode-extension");
    await writeTheme(path.join(repository, "themes", "default"), {
      templates: { p: "source" },
    });
    await writeTheme(path.join(packageRoot, "themes", "default"), {
      templates: { p: "outdated copy" },
    });

    const result = await new ThemeResolver({
      fsPath: packageRoot,
    }).resolveTheme("default", { isWorkspaceTrusted: false });

    expect(result.theme?.themePackage.templates.p).toBe("source");
  });

  it("uses only its own themes when installed", () => {
    const installed = path.join(extensionRoot, "shm11c3.md-hinagata-0.3.0");

    expect(
      new ThemeResolver({ fsPath: installed }).getBundledThemeRoots(),
    ).toEqual([path.join(installed, "themes")]);
  });

  it("loads the repository bundled default theme when injected for local development", async () => {
    const extensionPackageRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionPackageRoot },
      {
        bundledThemeRoots: [
          path.resolve(extensionPackageRoot, "..", "..", "themes"),
        ],
      },
    );

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: false,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.theme?.source).toBe("bundled");
    expect(result.theme?.themePackage.id).toBe("default");
    expect(result.theme?.themePackage.templates.h1).toContain("<h1");
    expect(
      result.theme?.files
        .filter((file) => file.kind === "template")
        .map((file) => path.extname(file.path)),
    ).toEqual(
      Object.keys(result.theme?.themePackage.templates ?? {}).map(
        () => ".hinagata",
      ),
    );
  });

  it("loads workspace themes that still reference .hbs templates without diagnostics", async () => {
    const templates = {
      h1: "<h1>{{text}}</h1>",
      p: "<p>{{{inner_html}}}</p>",
    };
    const themesRoot = path.join(workspaceRoot, ".md-hinagata", "themes");
    await writeTheme(path.join(themesRoot, "legacy"), {
      id: "legacy",
      templateExtension: ".hbs",
      templates,
    });
    await writeTheme(path.join(themesRoot, "current"), {
      id: "current",
      templates,
    });
    const resolver = new ThemeResolver({ fsPath: extensionRoot });
    const context = {
      isWorkspaceTrusted: true,
      workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
    };

    const legacy = await resolver.resolveTheme("legacy", context);
    const current = await resolver.resolveTheme("current", context);

    expect(legacy.diagnostics).toEqual([]);
    expect(legacy.theme?.source).toBe("workspace");
    expect(legacy.theme?.files.map((file) => file.label)).toEqual([
      "theme.json",
      "styles.css",
      "h1.hbs",
      "p.hbs",
    ]);
    expect(legacy.theme?.themePackage.templates).toEqual(templates);
    expect(current.theme?.themePackage.templates).toEqual(templates);
  });

  it("rejects path-like theme ids before reading theme files", async () => {
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      {
        readTextFile: async () => {
          throw new Error("theme files should not be read");
        },
      },
    );

    await expect(
      resolver.resolveTheme("../default", { isWorkspaceTrusted: true }),
    ).resolves.toEqual({
      diagnostics: [
        {
          message: "Invalid theme id '../default'.",
          source: "theme",
        },
      ],
    });
    expect(
      resolver.canSelectTheme("../default", { isWorkspaceTrusted: true }),
    ).toBe(false);
  });

  it("reports missing bundled template files", async () => {
    const themeRoot = path.join(bundledThemeRoot, "default");
    await mkdir(path.join(themeRoot, "templates"), { recursive: true });
    await writeFile(path.join(themeRoot, "styles.css"), ".default {}", "utf8");
    await writeFile(
      path.join(themeRoot, "templates", "h1.hinagata"),
      "<h1>{{text}}</h1>",
      "utf8",
    );
    await writeFile(
      path.join(themeRoot, "theme.json"),
      `${JSON.stringify({
        entryCss: "styles.css",
        id: "default",
        name: "Default",
        templates: {
          h1: "templates/h1.hinagata",
          p: "templates/p.hinagata",
        },
        version: "0.1.0",
      })}\n`,
      "utf8",
    );
    const resolver = new ThemeResolver({ fsPath: extensionRoot });

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: false,
    });

    expect(result.theme?.themePackage.templates).toEqual({
      h1: "<h1>{{text}}</h1>",
    });
    expect(result.diagnostics).toEqual([
      {
        file: path.join(themeRoot, "theme.json"),
        message:
          "Bundled theme 'default' is missing template 'templates/p.hinagata'.",
        source: "theme",
      },
    ]);
  });

  it("loads a theme without a stylesheet", async () => {
    const themeRoot = path.join(bundledThemeRoot, "default");
    await writeTheme(themeRoot, { templates: { p: "<p>" } });
    const manifestPath = path.join(themeRoot, "theme.json");
    const { entryCss, ...manifest } = JSON.parse(
      await readFile(manifestPath, "utf8"),
    );
    expect(entryCss).toBe("styles.css");
    const resolver = new ThemeResolver({ fsPath: extensionRoot });
    const resolve = () =>
      resolver.resolveTheme("default", { isWorkspaceTrusted: false });

    await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
    const { diagnostics, theme } = await resolve();
    expect(diagnostics).toEqual([]);
    expect(theme?.themePackage.css).toBeUndefined();
    expect(theme?.files.map(({ kind }) => kind)).toEqual([
      "manifest",
      "template",
    ]);

    for (const invalidValue of ["", null, 1]) {
      await writeFile(
        manifestPath,
        JSON.stringify({ ...manifest, entryCss: invalidValue }),
        "utf8",
      );
      const result = await resolve();
      expect(result.theme).toBeUndefined();
      expect(result.diagnostics[0]?.message).toMatch(
        /entryCss must be a non-empty string when present\.$/,
      );
    }
  });

  it("reads theme files without a byte order mark", async () => {
    const themeRoot = path.join(bundledThemeRoot, "default");
    await writeTheme(themeRoot, { templates: { h1: "<h1>{{text}}</h1>" } });
    for (const file of ["theme.json", "templates/h1.hinagata"]) {
      const filePath = path.join(themeRoot, file);
      await writeFile(
        filePath,
        `\uFEFF${await readFile(filePath, "utf8")}`,
        "utf8",
      );
    }

    const result = await new ThemeResolver({
      fsPath: extensionRoot,
    }).resolveTheme("default", { isWorkspaceTrusted: false });

    expect(result.diagnostics).toEqual([]);
    expect(result.theme?.themePackage.templates.h1).toBe("<h1>{{text}}</h1>");
  });

  it("reports invalid bundled theme manifests", async () => {
    const themeRoot = path.join(bundledThemeRoot, "default");
    await mkdir(themeRoot, { recursive: true });
    await writeFile(path.join(themeRoot, "theme.json"), "{", "utf8");
    const resolver = new ThemeResolver({ fsPath: extensionRoot });

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: false,
    });

    expect(result.theme).toBeUndefined();
    expect(result.diagnostics).toEqual([
      {
        file: path.join(themeRoot, "theme.json"),
        message: expect.stringContaining("Invalid theme manifest"),
        source: "theme",
      },
    ]);
  });

  it("prefers workspace themes when the workspace is trusted", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: {
        h1: "<h1>bundled {{text}}</h1>",
      },
    });
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "default"),
      {
        templates: {
          h1: "<h1>workspace {{text}}</h1>",
        },
      },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      {
        workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
      },
    );

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: true,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.theme?.source).toBe("workspace");
    expect(result.theme?.themePackage.templates.h1).toBe(
      "<h1>workspace {{text}}</h1>",
    );
  });

  it("uses bundled themes in untrusted workspaces", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: {
        h1: "<h1>bundled {{text}}</h1>",
      },
    });
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "default"),
      {
        templates: {
          h1: "<h1>workspace {{text}}</h1>",
        },
      },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      {
        workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
      },
    );

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: false,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.theme?.source).toBe("bundled");
    expect(result.theme?.themePackage.templates.h1).toBe(
      "<h1>bundled {{text}}</h1>",
    );
  });

  it("lists selectable workspace themes before bundled themes", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: {
        h1: "<h1>bundled {{text}}</h1>",
      },
    });
    await writeTheme(path.join(bundledThemeRoot, "bundled-only"), {
      id: "bundled-only",
      templates: {
        h1: "<h1>bundled only {{text}}</h1>",
      },
    });
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "default"),
      {
        templates: {
          h1: "<h1>workspace {{text}}</h1>",
        },
      },
    );
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "workspace-only"),
      {
        id: "workspace-only",
        templates: {
          h1: "<h1>workspace only {{text}}</h1>",
        },
      },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      {
        workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
      },
    );

    await expect(
      resolver.listSelectableThemes({ isWorkspaceTrusted: true }),
    ).resolves.toEqual([
      {
        id: "default",
        source: "workspace",
      },
      {
        id: "workspace-only",
        source: "workspace",
      },
      {
        id: "bundled-only",
        source: "bundled",
      },
    ]);
  });

  it("lists bundled themes but not workspace themes in untrusted workspaces", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: {},
    });
    await writeTheme(path.join(bundledThemeRoot, "bundled-only"), {
      id: "bundled-only",
      templates: {},
    });
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "workspace-only"),
      {
        id: "workspace-only",
        templates: {},
      },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      {
        workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
      },
    );

    await expect(
      resolver.listSelectableThemes({ isWorkspaceTrusted: false }),
    ).resolves.toEqual([
      {
        id: "bundled-only",
        source: "bundled",
      },
      {
        id: "default",
        source: "bundled",
      },
    ]);
  });

  it("excludes directories without a valid theme manifest from selectable themes", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: {},
    });
    await mkdir(path.join(bundledThemeRoot, "not-a-theme"), {
      recursive: true,
    });
    const resolver = new ThemeResolver({ fsPath: extensionRoot });

    await expect(
      resolver.listSelectableThemes({ isWorkspaceTrusted: false }),
    ).resolves.toEqual([
      {
        id: "default",
        source: "bundled",
      },
    ]);
  });

  it("reports a broken workspace theme and falls back to bundled themes", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: {
        h1: "<h1>bundled {{text}}</h1>",
      },
    });
    const workspaceThemeRoot = path.join(
      workspaceRoot,
      ".md-hinagata",
      "themes",
      "default",
    );
    await mkdir(workspaceThemeRoot, { recursive: true });
    await writeFile(path.join(workspaceThemeRoot, "theme.json"), "{", "utf8");
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      {
        workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
      },
    );

    const result = await resolver.resolveTheme("default", {
      isWorkspaceTrusted: true,
    });

    expect(result.theme?.source).toBe("bundled");
    expect(result.diagnostics).toEqual([
      {
        file: path.join(workspaceThemeRoot, "theme.json"),
        message: expect.stringContaining("Invalid theme manifest"),
        source: "theme",
      },
    ]);
  });

  it.each([
    { name: "" },
    { id: "other" },
    { templates: { h1: 1 } },
    { templates: undefined },
  ])("does not use a workspace theme with %j", async (invalid) => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: { h1: "bundled" },
    });
    const themeRoot = path.join(workspaceRoot, ".md-hinagata/themes/default");
    await writeTheme(themeRoot, { templates: { h1: "workspace" } });
    const manifestPath = path.join(themeRoot, "theme.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    await writeFile(
      manifestPath,
      JSON.stringify({ ...manifest, ...invalid }),
      "utf8",
    );

    const result = await new ThemeResolver(
      { fsPath: extensionRoot },
      { workspaceFolders: [{ uri: { fsPath: workspaceRoot } }] },
    ).resolveTheme("default", { isWorkspaceTrusted: true });

    expect(result.theme?.source).toBe("bundled");
    expect(result.diagnostics).toHaveLength(1);
  });

  it("reports missing bundled themes", async () => {
    const resolver = new ThemeResolver({ fsPath: extensionRoot });

    const result = await resolver.resolveTheme("missing", {
      isWorkspaceTrusted: false,
    });

    expect(result.theme).toBeUndefined();
    expect(result.diagnostics).toEqual([
      {
        message: "Bundled theme 'missing' is missing theme.json.",
        source: "theme",
      },
    ]);
  });

  it("discovers themes relative to the document directory under the workspace root", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: { h1: "<h1>bundled {{text}}</h1>" },
    });
    const documentDirectory = path.join(workspaceRoot, "docs", "guide");
    await writeTheme(
      path.join(documentDirectory, ".md-hinagata", "themes", "nested"),
      { id: "nested", templates: { h1: "<h1>nested {{text}}</h1>" } },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      { workspaceFolders: [{ uri: { fsPath: workspaceRoot } }] },
    );

    const result = await resolver.resolveTheme("nested", {
      isWorkspaceTrusted: true,
      documentDirectory,
    });

    expect(result.theme?.source).toBe("workspace");
    expect(result.theme?.themePackage.templates.h1).toBe(
      "<h1>nested {{text}}</h1>",
    );
  });

  it("prefers the nearest document-relative theme over the workspace root theme", async () => {
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "shared"),
      { id: "shared", templates: { h1: "<h1>root {{text}}</h1>" } },
    );
    const documentDirectory = path.join(workspaceRoot, "docs", "guide");
    await writeTheme(
      path.join(documentDirectory, ".md-hinagata", "themes", "shared"),
      { id: "shared", templates: { h1: "<h1>nested {{text}}</h1>" } },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      { workspaceFolders: [{ uri: { fsPath: workspaceRoot } }] },
    );

    const result = await resolver.resolveTheme("shared", {
      isWorkspaceTrusted: true,
      documentDirectory,
    });

    expect(result.theme?.themePackage.templates.h1).toBe(
      "<h1>nested {{text}}</h1>",
    );
  });

  it("does not discover document-relative themes in untrusted workspaces", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: { h1: "<h1>bundled {{text}}</h1>" },
    });
    const documentDirectory = path.join(workspaceRoot, "docs", "guide");
    await writeTheme(
      path.join(documentDirectory, ".md-hinagata", "themes", "nested"),
      { id: "nested", templates: { h1: "<h1>nested {{text}}</h1>" } },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      { workspaceFolders: [{ uri: { fsPath: workspaceRoot } }] },
    );

    const result = await resolver.resolveTheme("nested", {
      isWorkspaceTrusted: false,
      documentDirectory,
    });

    expect(result.theme).toBeUndefined();
  });

  it("discovers document-relative themes when the document is outside every workspace folder", async () => {
    const documentDirectory = path.join(workspaceRoot, "standalone");
    await writeTheme(
      path.join(documentDirectory, ".md-hinagata", "themes", "solo"),
      { id: "solo", templates: { h1: "<h1>solo {{text}}</h1>" } },
    );
    const resolver = new ThemeResolver({ fsPath: extensionRoot });

    const result = await resolver.resolveTheme("solo", {
      isWorkspaceTrusted: true,
      documentDirectory,
    });

    expect(result.theme?.source).toBe("workspace");
    expect(result.theme?.themePackage.templates.h1).toBe(
      "<h1>solo {{text}}</h1>",
    );
  });

  it("lists document-relative themes before the workspace root themes", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: { h1: "<h1>bundled {{text}}</h1>" },
    });
    await writeTheme(
      path.join(workspaceRoot, ".md-hinagata", "themes", "root-theme"),
      { id: "root-theme", templates: { h1: "<h1>root {{text}}</h1>" } },
    );
    const documentDirectory = path.join(workspaceRoot, "docs", "guide");
    await writeTheme(
      path.join(documentDirectory, ".md-hinagata", "themes", "nested"),
      { id: "nested", templates: { h1: "<h1>nested {{text}}</h1>" } },
    );
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      { workspaceFolders: [{ uri: { fsPath: workspaceRoot } }] },
    );

    const themes = await resolver.listSelectableThemes({
      isWorkspaceTrusted: true,
      documentDirectory,
    });

    const ids = themes.map((theme) => theme.id);
    expect(ids).toContain("nested");
    expect(ids).toContain("root-theme");
    expect(ids).toContain("default");
    expect(ids.indexOf("nested")).toBeLessThan(ids.indexOf("root-theme"));
  });

  it("does not climb above the containing workspace folder", async () => {
    await writeTheme(path.join(bundledThemeRoot, "default"), {
      templates: { h1: "<h1>bundled {{text}}</h1>" },
    });
    await writeTheme(
      path.join(testRoot, ".md-hinagata", "themes", "ancestor"),
      { id: "ancestor", templates: { h1: "<h1>ancestor {{text}}</h1>" } },
    );
    const documentDirectory = path.join(workspaceRoot, "docs", "guide");
    const resolver = new ThemeResolver(
      { fsPath: extensionRoot },
      { workspaceFolders: [{ uri: { fsPath: workspaceRoot } }] },
    );

    const result = await resolver.resolveTheme("ancestor", {
      isWorkspaceTrusted: true,
      documentDirectory,
    });

    expect(result.theme).toBeUndefined();
  });
});

async function writeTheme(
  themeRoot: string,
  options: {
    css?: string;
    id?: string;
    name?: string;
    templateExtension?: ".hbs" | ".hinagata";
    templates: Record<string, string>;
  },
) {
  await mkdir(path.join(themeRoot, "templates"), { recursive: true });
  const templates: Record<string, string> = {};
  for (const [key, template] of Object.entries(options.templates)) {
    const templatePath = `templates/${key}${options.templateExtension ?? ".hinagata"}`;
    templates[key] = templatePath;
    await writeFile(path.join(themeRoot, templatePath), template, "utf8");
  }

  await writeFile(
    path.join(themeRoot, "styles.css"),
    options.css ?? ".theme {}",
    "utf8",
  );
  await writeFile(
    path.join(themeRoot, "theme.json"),
    `${JSON.stringify(
      {
        entryCss: "styles.css",
        id: options.id ?? "default",
        name: options.name ?? "Default",
        templates,
        version: "0.1.0",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}
