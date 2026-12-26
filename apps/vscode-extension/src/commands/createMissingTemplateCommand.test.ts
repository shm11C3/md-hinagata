import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeResolver } from "../services/themeResolver.js";
import {
  type CreateMissingTemplateOptions,
  createMissingTemplate,
} from "./createMissingTemplateCommand.js";

const MANIFEST = `{
  "id": "custom",
  "name": "Custom",
  "version": "1",
  "entryCss": "styles.css",
  "templates": { "p": "p.hbs" }
}
`;

describe("createMissingTemplate", () => {
  let root: string;
  let themeRoot: string;
  let manifestPath: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "md-hinagata-missing-"));
    themeRoot = path.join(root, ".md-hinagata/themes/custom");
    manifestPath = path.join(themeRoot, "theme.json");
    await writeTheme(themeRoot, MANIFEST, { "p.hbs": "<p>own</p>" });
    await writeTheme(
      path.join(root, "extension/themes/default"),
      JSON.stringify({
        ...JSON.parse(MANIFEST),
        id: "default",
        templates: { h4: "t/h4.hinagata", hr: "t/hr.hinagata", p: "p.hbs" },
      }),
      { "p.hbs": "<p>", "t/h4.hinagata": "<h4>", "t/hr.hinagata": "<hr>" },
    );
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  const run = async (
    overrides: Partial<CreateMissingTemplateOptions> = {},
    theme: string | undefined = "custom",
  ) => {
    const messages: string[] = [];
    const options = {
      documentUri: pathToFileURL(path.join(root, "article.md")).toString(),
      hasUnsavedChanges: () => false,
      isTrusted: true,
      notifier: {
        showErrorMessage: (message) => messages.push(`error:${message}`),
        showInformationMessage: (message) => messages.push(`info:${message}`),
        showWarningMessage: (message) => messages.push(`warning:${message}`),
      },
      onManifestChanged: vi.fn(),
      openFile: vi.fn(async () => undefined),
      pickTemplates: vi.fn(async (items) => items),
      refreshDocument: vi.fn(
        async () => ({ diagnostics: [], frontmatter: { theme } }) as never,
      ),
      themeResolver: new ThemeResolver({
        fsPath: path.join(root, "extension"),
      }),
      ...overrides,
    } satisfies CreateMissingTemplateOptions;
    const keys = await createMissingTemplate(options);
    return { keys, messages, options };
  };
  const readManifest = () => readFile(manifestPath, "utf8");
  const listFiles = async () =>
    (await readdir(themeRoot, { recursive: true })).sort();

  it("copies the chosen templates and adds them to theme.json", async () => {
    const { keys, messages, options } = await run();

    expect(options.pickTemplates).toHaveBeenCalledWith([
      { description: "t/h4.hinagata", label: "h4" },
      { description: "t/hr.hinagata", label: "hr" },
    ]);
    expect(keys).toEqual(["h4", "hr"]);
    expect(messages).toEqual(["info:Created 2 templates in theme 'custom'."]);
    expect(await readManifest()).toBe(
      MANIFEST.replace(
        '"p.hbs" }',
        '"p.hbs", "h4": "t/h4.hinagata", "hr": "t/hr.hinagata" }',
      ),
    );
    expect(await readFile(path.join(themeRoot, "t/h4.hinagata"), "utf8")).toBe(
      "<h4>",
    );
    expect(await readFile(path.join(themeRoot, "p.hbs"), "utf8")).toBe(
      "<p>own</p>",
    );
    // Once to find the theme and once to update Preview.
    expect(options.refreshDocument).toHaveBeenCalledTimes(2);
    expect(options.onManifestChanged).toHaveBeenCalledWith(manifestPath);
    expect(options.openFile).not.toHaveBeenCalled();
  });

  it("opens a single created template", async () => {
    const { keys, options } = await run({ args: { templateKeys: ["hr"] } });

    expect(keys).toEqual(["hr"]);
    expect(options.pickTemplates).not.toHaveBeenCalled();
    expect(options.openFile).toHaveBeenCalledWith(
      path.join(themeRoot, "t/hr.hinagata"),
    );
  });

  it("reports created templates even when they cannot be shown", async () => {
    const { keys, messages } = await run({
      args: { templateKeys: ["hr"] },
      openFile: async () => {
        throw new Error("No editor.");
      },
    });

    expect(keys).toEqual(["hr"]);
    expect(messages).toEqual([
      "info:Created template 'hr' in theme 'custom'.",
      expect.stringMatching(/^warning:.*No editor\.$/),
    ]);
  });

  it.each([
    ["the workspace is untrusted", { isTrusted: false }, "warning:Workspace"],
    [
      "the document changed",
      { refreshDocument: async () => undefined },
      "error:The Markdown document has changed.",
    ],
    [
      "the theme is unknown",
      {
        refreshDocument: async () =>
          ({ diagnostics: [{ code: "invalid-frontmatter" }] }) as never,
      },
      "error:The frontmatter of the document is invalid",
    ],
    [
      "theme.json has unsaved changes",
      { hasUnsavedChanges: () => true },
      "error:Save theme.json first",
    ],
    [
      "a requested template is not missing",
      { args: { templateKeys: ["p"] } },
      "error:Template 'p' is not missing.",
    ],
  ])("changes nothing when %s", async (_case, overrides, message) => {
    const files = await listFiles();

    const { keys, messages } = await run(overrides);

    expect(keys).toBeUndefined();
    expect(messages).toEqual([expect.stringContaining(message)]);
    expect(await readManifest()).toBe(MANIFEST);
    expect(await listFiles()).toEqual(files);
  });

  it.each([undefined, []])("does nothing when %j is picked", async (items) => {
    const { keys, messages } = await run({ pickTemplates: async () => items });

    expect(keys).toBeUndefined();
    expect(messages).toEqual([]);
    expect(await readManifest()).toBe(MANIFEST);
  });

  it.each([
    ["", "error:Theme 'default' is bundled"],
    ["unknown", "error:Theme 'unknown' was not found."],
  ])("explains why theme '%s' cannot be changed", async (theme, message) => {
    const { messages } = await run({}, theme);

    expect(messages).toEqual([expect.stringContaining(message)]);
  });

  it("explains that no template is missing", async () => {
    await run();
    const { messages } = await run();

    expect(messages).toEqual([
      "info:Theme 'custom' has every template of the default theme.",
    ]);
  });

  it.each([
    ["{", "It is not valid JSON"],
    ['{ "id": "custom" }', "Fix 'templates' in theme.json"],
  ])("does not touch a theme.json with %s", async (manifest, message) => {
    await writeFile(manifestPath, manifest, "utf8");
    const files = await listFiles();

    const { messages } = await run();

    expect(messages).toEqual([expect.stringContaining(message)]);
    expect(await readManifest()).toBe(manifest);
    expect(await listFiles()).toEqual(files);
  });

  it("keeps an existing file that theme.json does not list", async () => {
    await mkdir(path.join(themeRoot, "t"));
    await writeFile(path.join(themeRoot, "t/hr.hinagata"), "own", "utf8");
    const files = await listFiles();

    const { messages } = await run();

    expect(messages).toEqual([
      expect.stringContaining("'t/hr.hinagata' already exists"),
    ]);
    expect(await readFile(path.join(themeRoot, "t/hr.hinagata"), "utf8")).toBe(
      "own",
    );
    expect(await readManifest()).toBe(MANIFEST);
    expect(await listFiles()).toEqual(files);
  });

  it.each(["createFile", "writeFile"] as const)(
    "restores the theme when %s fails",
    async (failing) => {
      const files = new Map([[manifestPath, MANIFEST]]);
      let calls = 0;
      const write = (name: string) => async (file: string, content: string) => {
        files.set(file, content);
        calls += name === failing ? 1 : 0;
        // The second template, or the first write of theme.json.
        if (name === failing && calls === (name === "createFile" ? 2 : 1)) {
          if (name === "createFile") {
            files.delete(file);
          }
          throw new Error("Disk full.");
        }
      };

      const { keys, messages, options } = await run({
        fileSystem: {
          createFile: write("createFile"),
          exists: async () => false,
          readFile: async () => MANIFEST,
          removeFile: async (file) => {
            files.delete(file);
          },
          writeFile: write("writeFile"),
        },
      });

      expect(keys).toBeUndefined();
      expect(messages).toEqual([
        "error:Failed to create templates: Disk full.",
      ]);
      expect([...files]).toEqual([[manifestPath, MANIFEST]]);
      expect(options.onManifestChanged).not.toHaveBeenCalled();
    },
  );
});

async function writeTheme(
  themeRoot: string,
  manifest: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [file, content] of Object.entries({
    ...files,
    "styles.css": "",
    "theme.json": manifest,
  })) {
    const filePath = path.join(themeRoot, file);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content, "utf8");
  }
}
