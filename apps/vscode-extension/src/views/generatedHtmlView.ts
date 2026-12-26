import type * as vscode from "vscode";

import type {
  DocumentState,
  DocumentStateService,
} from "../services/documentStateService.js";

export const GENERATED_HTML_SCHEME = "md-hinagata-html";
/** The path is the title of the editor tab, and selects HTML highlighting. */
export const GENERATED_HTML_URI = `${GENERATED_HTML_SCHEME}:/Generated HTML.html`;

/** Provides the read-only document that follows the current Markdown document. */
export class GeneratedHtmlView {
  #html: string;
  readonly #subscription: vscode.Disposable;

  public constructor(
    private readonly documentStateService: Pick<
      DocumentStateService,
      "getState" | "subscribe"
    >,
    private readonly onChange: () => void,
  ) {
    this.#html = documentStateService.getState().generatedHtml;
    this.#subscription = this.documentStateService.subscribe((state) => {
      if (isWaitingForTransform(state) || state.generatedHtml === this.#html) {
        return;
      }
      this.#html = state.generatedHtml;
      this.refresh();
    });
  }

  /** Makes VS Code read the content again. */
  public refresh(): void {
    this.onChange();
  }

  public provideTextDocumentContent(): string {
    return this.#html;
  }

  public dispose(): void {
    this.#subscription.dispose();
  }
}

/** Showing the empty state in between would lose the scroll position. */
function isWaitingForTransform(state: DocumentState): boolean {
  return state.status === "active" && state.isStale;
}
