// Editor de código (CodeMirror 6) para los ejercicios. Tema oscuro si el sistema lo está.
import { EditorView, basicSetup } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";

export function createEditor(parent, doc, { label = "Editor de código", onRun, onChange, ts = false } = {}) {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const view = new EditorView({
    doc, parent,
    extensions: [
      basicSetup, javascript({ jsx: true, typescript: ts }), ...(dark ? [oneDark] : []),
      // Tab indenta; Esc y luego Tab salen del editor (teclado accesible). ⌘/Ctrl+Enter ejecuta los tests
      keymap.of([{ key: "Mod-Enter", run: () => (onRun?.(), true) }, indentWithTab]),
      EditorView.contentAttributes.of({ "aria-label": label }),
      EditorView.updateListener.of((u) => u.docChanged && onChange?.(u.state.doc.toString())),
      EditorView.theme({ "&": { fontSize: "14px", border: "1px solid var(--line)", borderRadius: "10px", overflow: "hidden" }, ".cm-scroller": { minHeight: "260px", maxHeight: "60vh", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" } }),
    ],
  });
  return { get: () => view.state.doc.toString(), set: (t) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } }), focus: () => view.focus() };
}
