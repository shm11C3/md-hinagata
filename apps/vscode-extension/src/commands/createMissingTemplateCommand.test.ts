import {
  chmod,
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
  nodeFileSystem,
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
      expect.stringContaining("already lists every template"),
    ]);
  });

  it.each([
    ["{", "Fix theme 'custom' first."],
    ["[]", "Fix theme 'custom' first."],
    [MANIFEST.replace('"custom"', '"other"'), "has manifest id 'other'"],
    [MANIFEST.replace('"version": "1",', ""), "Fix theme 'custom' first."],
  ])(
    "does not touch a theme that Preview cannot use: %s",
    async (manifest, message) => {
      await writeFile(manifestPath, manifest, "utf8");
      const files = await listFiles();

      const { messages } = await run();

      expect(messages).toEqual([expect.stringContaining(message)]);
      expect(await readManifest()).toBe(manifest);
      expect(await listFiles()).toEqual(files);
    },
  );

  it("does not damage a theme.json in another encoding", async () => {
    // "日本" in Shift_JIS.
    const bytes = Buffer.concat([
      Buffer.from(MANIFEST.split("Custom")[0] ?? ""),
      Buffer.from([0x93, 0xfa, 0x96, 0x7b]),
      Buffer.from(MANIFEST.split("Custom")[1] ?? ""),
    ]);
    await writeFile(manifestPath, bytes);

    const { messages } = await run();

    expect(messages).toEqual(["error:Save 'theme.json' as UTF-8 first."]);
    expect(await readFile(manifestPath)).toEqual(bytes);
  });

  it("adds the templates of two calls at the same time", async () => {
    await Promise.all(
      ["h4", "hr"].map((key) => run({ args: { templateKeys: [key] } })),
    );

    expect(
      Object.keys(JSON.parse(await readManifest()).templates).sort(),
    ).toEqual(["h4", "hr", "p"]);
  });

  it("never overwrites a file that appears after the check", async () => {
    const filePath = path.join(themeRoot, "p.hbs");

    await expect(nodeFileSystem.createFile(filePath, "new")).rejects.toThrow(
      "EEXIST",
    );
    expect(await readFile(filePath, "utf8")).toBe("<p>own</p>");
  });

  // Windows and the root user ignore this mode.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "leaves no templates behind when theme.json is read-only",
    async () => {
      await chmod(manifestPath, 0o444);

      const { messages } = await run();

      expect(messages).toEqual([
        expect.stringMatching(/^error:Failed to create templates: EACCES/),
      ]);
      expect((await listFiles()).filter((file) => /h[4r]/.test(file))).toEqual(
        [],
      );
      await chmod(manifestPath, 0o644);
      expect((await run()).keys).toEqual(["h4", "hr"]);
    },
  );

  it("restores a theme.json that was cut inside a character", async () => {
    const source = MANIFEST.replace("Custom", "日本");
    await writeFile(manifestPath, source, "utf8");
    let isFirstWrite = true;

    const { messages } = await run({
      fileSystem: {
        ...nodeFileSystem,
        writeFile: async (filePath, content) => {
          if (isFirstWrite) {
            isFirstWrite = false;
            const bytes = Buffer.from(content);
            await writeFile(
              filePath,
              bytes.subarray(0, bytes.indexOf("日") + 1),
            );
            throw new Error("Disk full.");
          }
          await nodeFileSystem.writeFile(filePath, content);
        },
      },
    });

    expect(messages).toEqual(["error:Failed to create templates: Disk full."]);
    expect(await readManifest()).toBe(source);
  });

  it("names the new files that could not be removed", async () => {
    const { messages } = await run({
      fileSystem: {
        ...nodeFileSystem,
        removeFile: async (filePath) => {
          if (filePath.endsWith("h4.hinagata")) {
            throw new Error("Busy.");
          }
          await nodeFileSystem.removeFile(filePath);
        },
        writeFile: async () => {
          throw new Error("Disk full.");
        },
      },
    });

    expect(messages).toEqual([
      expect.stringMatching(/try again: h4\.hinagata\. Disk full\.$/),
    ]);
    expect(await listFiles()).not.toContain(path.join("t", "hr.hinagata"));
  });

  it("removes a template that was only partly written", async () => {
    const filePath = path.join(themeRoot, "partial.hinagata");
    const unwritable = Symbol("content") as unknown as string;

    await expect(
      nodeFileSystem.createFile(filePath, unwritable),
    ).rejects.toThrow();
    expect(await listFiles()).not.toContain("partial.hinagata");
  });

  it("keeps the byte order mark of theme.json", async () => {
    await writeFile(manifestPath, `\uFEFF${MANIFEST}`, "utf8");

    expect((await run()).keys).toEqual(["h4", "hr"]);
    expect((await readManifest()).startsWith("\uFEFF{")).toBe(true);
  });

  it("never changes the bundled theme that replaces a broken one", async () => {
    const broken = path.join(root, ".md-hinagata/themes/default");
    await writeTheme(broken, '{ "id": "default" }', {});
    const bundledRoot = path.join(root, "extension/themes/default");
    const before = await readFile(path.join(bundledRoot, "theme.json"), "utf8");

    const { messages } = await run({}, "default");

    expect(messages).toEqual([
      expect.stringContaining("error:Fix theme 'default' first."),
    ]);
    expect(await readFile(path.join(bundledRoot, "theme.json"), "utf8")).toBe(
      before,
    );
  });

  it("keeps the files when theme.json may already list them", async () => {
    const removeFile = vi.fn(async () => {});
    let content = MANIFEST;
    const { messages } = await run({
      fileSystem: {
        createFile: async () => {},
        exists: async () => false,
        readFile: async () => content,
        removeFile,
        writeFile: async (_file, next) => {
          content = next.slice(0, 20);
          throw new Error("Disk full.");
        },
      },
    });

    expect(messages).toEqual([
      expect.stringMatching(/could not be restored.*Disk full\.$/),
    ]);
    expect(removeFile).not.toHaveBeenCalled();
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
          readFile: async (file) => files.get(file) ?? "",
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
