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
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { DiagramImageFormat } from "../panels/previewMessages.js";
import { formatDiagnostic } from "../services/diagnosticsService.js";
import { DiagramImageService } from "./diagramImageService.js";

/** A black 40 x 20 pixel PNG, which is 20 x 10 CSS pixels at 2x. */
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000028000000140100000000d73d42160000000c4944415478da6360181800000078000135336ea40000000049454e44ae426082",
  "hex",
).toString("base64");
const SVG = '<svg id="x" width="20" height="10"></svg>';

let directory: string;
let documentUri: string;
let format: DiagramImageFormat;
let isTrusted: boolean;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "md-hinagata-diagrams-"));
  documentUri = pathToFileURL(path.join(directory, "my 記事.md")).href;
  format = "png";
  isTrusted = true;
});

afterEach(async () => {
  await rm(directory, { force: true, recursive: true });
});

describe("DiagramImageService", () => {
  it("asks for rendering, then reuses the stored image", async () => {
    const service = createService();

    const first = await service.resolve(documentUri, diagrams("A", "B", "A"));
    expect(first.images).toEqual([]);
    expect(first.directory).toBeUndefined();
    expect(first.pending.map(({ source }) => source)).toEqual(["A", "B"]);
    expect(first.diagnostics).toEqual([
      {
        code: "mermaid-not-rendered",
        message:
          "3 diagrams have no image yet. Open Preview to create the missing images.",
        severity: "info",
        source: "extension",
      },
    ]);
    expect(await listAssets()).toBeUndefined();

    await storeAll(service, first.pending);
    const second = await service.resolve(documentUri, diagrams("A", "B", "A"));

    expect(second.pending).toEqual([]);
    expect(second.diagnostics).toEqual([]);
    expect(second.directory).toBe(assetsDirectory());
    const [keyA, keyB] = first.pending.map(({ key }) => key);
    expect(second.images).toEqual(
      [keyA, keyB, keyA].map((key, index) => ({
        alt: undefined,
        height: 10,
        index,
        source: ["A", "B", "A"][index],
        src: `my%20%E8%A8%98%E4%BA%8B.assets/mermaid-${key}.png`,
        width: 20,
      })),
    );

    // A new session finds the same files.
    const nextSession = await createService().resolve(
      documentUri,
      diagrams("A", "B", "A"),
    );
    expect(nextSession.images).toEqual(second.images);
  });

  it("names files by renderer version, format, and source", async () => {
    const keys = new Set<string | undefined>();
    for (const version of ["1.0.0", "2.0.0"]) {
      for (const imageFormat of ["png", "svg"] as const) {
        format = imageFormat;
        const { pending } = await createService(version).resolve(
          documentUri,
          diagrams("A", "B"),
        );
        for (const { key } of pending) {
          expect(key).toMatch(/^[0-9a-f]{16}$/);
          keys.add(key);
        }
      }
    }
    expect(keys.size).toBe(8);
  });

  it("stores SVG images", async () => {
    format = "svg";
    const service = createService();
    const { pending } = await service.resolve(documentUri, diagrams("A"));
    const key = pending[0]?.key ?? "";
    await service.storeImage(documentUri, "svg", key, SVG);

    const { images } = await service.resolve(documentUri, diagrams("A"));
    expect(images[0]).toMatchObject({ height: 10, width: 20 });
    expect(
      await readFile(
        path.join(assetsDirectory(), `mermaid-${key}.svg`),
        "utf8",
      ),
    ).toBe(SVG);
  });

  it("takes the alternative text from accTitle", async () => {
    const source = "graph TD\n  accTitle: Login & sign up \n  A --> B";
    const service = createService();
    const { pending } = await service.resolve(documentUri, diagrams(source));
    await storeAll(service, pending);

    const { images } = await service.resolve(documentUri, diagrams(source));
    expect(images[0]?.alt).toBe("Login & sign up");
  });

  it("renders a damaged image again", async () => {
    const service = createService();
    const first = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, first.pending);
    const [fileName] = (await listAssets()) ?? [];
    await writeFile(path.join(assetsDirectory(), fileName ?? ""), "damaged");

    const second = await service.resolve(documentUri, diagrams("A"));
    expect(second.images).toEqual([]);
    expect(second.pending).toEqual(first.pending);
  });

  it("keeps the source output in untrusted workspaces and unsaved documents", async () => {
    const service = createService();
    const trusted = await service.resolve(documentUri, diagrams("A"));
    isTrusted = false;

    const untrusted = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, trusted.pending);
    expect(untrusted.images).toEqual([]);
    expect(untrusted.pending).toEqual([]);
    expect(untrusted.diagnostics[0]?.message).toContain("untrusted");
    expect(await service.removeUnusedImages(documentUri)).toBe(0);

    isTrusted = true;
    const unsaved = await service.resolve("untitled:Untitled-1", diagrams("A"));
    expect(unsaved.pending).toEqual([]);
    expect(unsaved.diagnostics[0]?.message).toContain("Save the document");
    expect(await listAssets()).toBeUndefined();
  });

  it("warns about diagrams that cannot be rendered until a retry", async () => {
    const service = createService();
    const sources = diagrams("SECRET", "A");
    const first = await service.resolve(documentUri, sources);
    service.reportRenderFailure(first.pending[0]?.key ?? "", {
      line: 3,
      reason: "syntax",
    });
    await service.storeImage(
      documentUri,
      "png",
      first.pending[1]?.key ?? "",
      "bm90",
    );

    const second = await service.resolve(documentUri, sources);
    expect(second.pending).toEqual([]);
    expect(second.diagnostics).toEqual(
      [
        "Diagram 1 could not be rendered: syntax error on line 3.",
        "Diagram 2 could not be rendered: the image could not be created.",
      ].map((message) => ({
        code: "mermaid-render-failed",
        message,
        severity: "warning",
        source: "extension",
      })),
    );
    expect(await listAssets()).toBeUndefined();

    service.clearFailures();
    const third = await service.resolve(documentUri, sources);
    expect(third.pending).toHaveLength(2);
  });

  it("warns once an image cannot be written, without retrying", async () => {
    await writeFile(assetsDirectory(), "a file blocks the directory");
    const service = createService();
    const { pending } = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, pending);

    const result = await service.resolve(documentUri, diagrams("A"));
    expect(result.pending).toEqual([]);
    expect(result.diagnostics.map(formatDiagnostic)).toEqual([
      "mermaid-image-write-failed: The image of diagram 1 could not be written to 'my 記事.assets' (EEXIST).",
    ]);
  });

  it("stores only images that the current document asked for", async () => {
    const service = createService();
    await service.resolve(documentUri, diagrams("A"));

    await service.storeImage(documentUri, "png", "0123456789abcdef", PNG);
    await service.storeImage(documentUri, "png", "../../escape", PNG);

    expect(await listAssets()).toBeUndefined();
    expect(await readdir(directory)).toEqual([]);
  });

  it("removes versions that this session wrote and the document replaced", async () => {
    const service = createService();
    const first = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, first.pending);
    const second = await service.resolve(documentUri, diagrams("B"));
    // The old image stays until the new one is ready.
    expect(await listAssets()).toHaveLength(1);

    await storeAll(service, second.pending);
    await service.resolve(documentUri, diagrams("B"));
    expect(await listAssets()).toEqual([
      `mermaid-${second.pending[0]?.key}.png`,
    ]);
  });

  it("keeps the images of the latest refresh when refreshes overlap", async () => {
    // Only images from the same session are removed, so "A" stays on disk.
    const earlierSession = createService();
    const older = await earlierSession.resolve(documentUri, diagrams("A"));
    await storeAll(earlierSession, older.pending);
    const service = createService();
    const newer = await service.resolve(documentUri, diagrams("B"));
    await storeAll(service, newer.pending);

    // The older refresh reads more files, so it would finish last.
    const [, latest] = await Promise.all([
      service.resolve(documentUri, diagrams(...Array(50).fill("A"))),
      service.resolve(documentUri, diagrams("B")),
    ]);

    expect(latest.pending).toEqual([]);
    expect(latest.images).toHaveLength(1);
    expect(await listAssets()).toContain(
      path.basename(latest.images[0]?.src ?? ""),
    );
  });

  it("keeps the images of documents that differ only in their extension", async () => {
    const service = createService();
    const markdownUri = documentUri.replace(/\.md$/, ".markdown");
    const first = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, first.pending);
    const second = await service.resolve(markdownUri, diagrams("B"));
    await service.storeImage(
      markdownUri,
      "png",
      second.pending[0]?.key ?? "",
      PNG,
    );

    const { images } = await service.resolve(markdownUri, diagrams("B"));
    await service.removeUnusedImages(markdownUri);
    expect(images[0]?.src).toMatch(
      /^my%20%E8%A8%98%E4%BA%8B\.markdown\.assets\//,
    );
    expect(await listAssets()).toHaveLength(1);
  });

  it.each([
    ["png", 24],
    ["svg", 40],
  ] as const)("renders a truncated %s again", async (imageFormat, length) => {
    format = imageFormat;
    const service = createService();
    const { pending } = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, pending);
    const [fileName = ""] = (await listAssets()) ?? [];
    const filePath = path.join(assetsDirectory(), fileName);
    const image = await readFile(filePath);
    expect(image.length).toBeGreaterThan(length);
    await writeFile(filePath, image.subarray(0, length));

    const truncated = await service.resolve(documentUri, diagrams("A"));
    expect(truncated.images).toEqual([]);
    expect(truncated.pending).toEqual(pending);

    await storeAll(service, truncated.pending);
    expect(
      (await service.resolve(documentUri, diagrams("A"))).images,
    ).toHaveLength(1);
  });

  it("removes only unused generated images on export", async () => {
    await mkdir(assetsDirectory());
    const unrelated = ["mermaid-notes.png", "photo.png"];
    for (const name of [...unrelated, "mermaid-0123456789abcdef.png"]) {
      await writeFile(path.join(assetsDirectory(), name), "");
    }
    const service = createService();
    const { pending } = await service.resolve(documentUri, diagrams("A"));
    await storeAll(service, pending);
    await service.resolve(documentUri, diagrams("A"));

    expect(await service.removeUnusedImages(documentUri)).toBe(1);
    expect(await listAssets()).toEqual(
      [`mermaid-${pending[0]?.key}.png`, ...unrelated].sort(),
    );
  });
});

function createService(rendererVersion = "1.0.0"): DiagramImageService {
  return new DiagramImageService({
    getFormat: () => format,
    isTrusted: () => isTrusted,
    rendererVersion,
  });
}

function diagrams(...sources: string[]) {
  return sources.map((source, index) => ({ index, source }));
}

async function storeAll(
  service: DiagramImageService,
  pending: readonly { key: string }[],
): Promise<void> {
  for (const { key } of pending) {
    await service.storeImage(
      documentUri,
      format,
      key,
      format === "png" ? PNG : SVG,
    );
  }
}

function assetsDirectory(): string {
  return path.join(directory, "my 記事.assets");
}

async function listAssets(): Promise<string[] | undefined> {
  try {
    return (await readdir(assetsDirectory())).sort();
  } catch {
    return undefined;
  }
}
