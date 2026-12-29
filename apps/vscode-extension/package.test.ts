import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { COMMAND_IDS } from "./src/commands/commandIds.js";
import { CSS_COLOR_PATTERN } from "./src/panels/previewPanel.js";
import { THEME_MANAGER_VIEW_ID } from "./src/views/themeEditorViewProvider.js";

interface ExtensionManifest {
  activationEvents?: string[];
  capabilities?: {
    untrustedWorkspaces?: {
      description?: string;
      restrictedConfigurations?: string[];
      supported: "limited" | boolean;
    };
  };
  contributes: {
    configuration: {
      properties: Record<string, { pattern?: string }>;
    };
    commands: Array<{
      command: string;
    }>;
    views: Record<
      string,
      Array<{ icon: string; id: string; name: string; type: string }>
    >;
    viewsContainers: {
      activitybar: Array<{ icon: string; id: string; title: string }>;
    };
  };
  engines: {
    vscode: string;
  };
  files: string[];
  license: string;
  main: string;
  scripts: Record<string, string>;
}

interface RootPackage {
  scripts: Record<string, string>;
}

const manifest = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as ExtensionManifest;

const rootPackage = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as RootPackage;

describe("extension manifest", () => {
  it("targets the current VS Code API baseline", () => {
    expect(manifest.engines.vscode).toBe("^1.120.0");
  });

  it("points to the bundled extension entrypoint", () => {
    expect(manifest.main).toBe("./dist/extension.js");
    expect(manifest.scripts.build).toBe(
      "node --experimental-strip-types ./esbuild.config.ts",
    );
    expect(manifest.scripts.bench).toBe("vitest bench");
    expect(rootPackage.scripts.bench).toBe(
      "pnpm --filter ./apps/vscode-extension run bench",
    );
    expect(manifest.scripts["test:coverage"]).toBe("vitest run --coverage");
    expect(rootPackage.scripts["test:coverage"]).toBe(
      "pnpm run test:coverage:rust && pnpm run test:coverage:vitest",
    );
    expect(rootPackage.scripts["test:coverage:rust"]).toBe(
      "cargo llvm-cov --workspace --summary-only",
    );
    expect(rootPackage.scripts["test:coverage:vitest"]).toBe(
      "pnpm --filter md-hinagata-vscode-extension run test:coverage",
    );
    expect(manifest.scripts["build:release"]).toBe(
      "node --experimental-strip-types ./esbuild.config.ts --release",
    );
    expect(rootPackage.scripts["build:release"]).toBe(
      "pnpm --filter md-hinagata-vscode-extension run build:release",
    );
    expect(manifest.scripts["test:e2e:packaged"]).toBe(
      "pnpm run build:release && pnpm run test:e2e:build && node --experimental-strip-types ./test/e2e/run.ts --packaged",
    );
    expect(rootPackage.scripts["test:e2e:packaged"]).toBe(
      "pnpm run build:wasm && pnpm --filter md-hinagata-vscode-extension run test:e2e:packaged",
    );
    expect(manifest.scripts.format).toBe(
      "pnpm --workspace-root exec biome format --write apps/vscode-extension",
    );
  });

  it("syncs Marketplace license files before VSCE packaging", () => {
    expect(manifest.license).toBe("MIT OR Apache-2.0");
    expect(manifest.scripts["vscode:prepublish"]).toBe(
      "pnpm --workspace-root run prepare:vscode-extension-package",
    );
    expect(rootPackage.scripts["prepare:vscode-extension-package"]).toBe(
      "node scripts/prepare-vscode-extension-package.mjs",
    );
  });

  it("packages only runtime VS Code extension assets", () => {
    expect(manifest.files).toEqual([
      "CHANGELOG.md",
      "LICENSE-APACHE",
      "LICENSE-MIT",
      "README.md",
      "dist/extension.js",
      "dist/theme.schema.json",
      "dist/webview/diagram-renderer.LICENSES.txt",
      "dist/webview/diagram-renderer.js",
      "language-configuration.json",
      "package.json",
      "resources/md-hinagata.png",
      "resources/md-hinagata.svg",
      "syntaxes/hinagata.tmLanguage.json",
      "themes/**",
      "wasm/md_hinagata_wasm.js",
      "wasm/md_hinagata_wasm_bg.wasm",
      "wasm/package.json",
    ]);

    expect(manifest.files).not.toContain("src/**");
    expect(manifest.files).not.toContain("test/**");
    expect(manifest.files).not.toContain("dist/**/*.map");
    expect(manifest.files).not.toContain("wasm/**/*.d.ts");
  });

  it("activates for Markdown documents so frontmatter completion can register", () => {
    expect(manifest.activationEvents).toEqual(["onLanguage:markdown"]);
  });

  it("contributes the public command ids", () => {
    const contributedCommands = manifest.contributes.commands.map(
      ({ command }) => command,
    );

    expect(contributedCommands).toEqual([
      COMMAND_IDS.openPreview,
      COMMAND_IDS.copyGeneratedHtml,
      COMMAND_IDS.openGeneratedHtml,
      COMMAND_IDS.exportDiagramImages,
      COMMAND_IDS.exportFullHtml,
      COMMAND_IDS.selectTheme,
      COMMAND_IDS.validateTheme,
      COMMAND_IDS.createThemeFromDefault,
      COMMAND_IDS.createMissingTemplate,
    ]);
  });

  it("accepts the same preview backgrounds as Preview, or none", () => {
    const { pattern } =
      manifest.contributes.configuration.properties[
        "md-hinagata.previewBackground"
      ] ?? {};

    expect(pattern).toBe(CSS_COLOR_PATTERN.source.replace(/\$$/, "?$"));
  });

  it("declares limited untrusted workspace support", () => {
    const untrustedWorkspaces = manifest.capabilities?.untrustedWorkspaces;

    expect(untrustedWorkspaces).toBeDefined();
    expect(untrustedWorkspaces?.supported).toBe("limited");
    expect(untrustedWorkspaces?.description).toMatch(/workspace themes/i);
    expect(untrustedWorkspaces?.description).toMatch(/untrusted workspaces/i);
  });

  it("contributes the theme manager view", () => {
    expect(manifest.contributes.viewsContainers.activitybar).toEqual([
      {
        icon: "resources/md-hinagata.svg",
        id: "md-hinagata",
        title: "md-hinagata",
      },
    ]);
    expect(manifest.contributes.views["md-hinagata"]).toEqual([
      {
        icon: "resources/md-hinagata.svg",
        id: THEME_MANAGER_VIEW_ID,
        name: "Theme Manager",
        type: "webview",
      },
    ]);
  });
});
