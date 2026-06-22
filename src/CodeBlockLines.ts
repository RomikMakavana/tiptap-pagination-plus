import { Extension, InputRule, Node } from "@tiptap/core";
import { Fragment, Node as PMNode, Schema } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

function splitTextToLines(schema: Schema, text: string): Fragment {
  const codeLine = schema.nodes.codeLine;
  const lines = text.replace(/\n$/, "").split("\n");
  return Fragment.from(
    lines.map((l) => codeLine.create(null, l ? schema.text(l) : null))
  );
}

export const CodeLine = Node.create({
  name: "codeLine",
  content: "text*",
  marks: "",
  code: true,
  whitespace: "pre",
  defining: true,
  parseHTML() {
    return [{ tag: "div.rm-code-line", preserveWhitespace: "full" }];
  },
  renderHTML() {
    return ["div", { class: "rm-code-line" }, 0];
  },
});

export interface CodeBlockLinesOptions {
  languageClassPrefix: string;
}

export const CodeBlock = Node.create<CodeBlockLinesOptions>({
  name: "codeBlock",
  group: "block",
  content: "codeLine+",
  defining: true,
  isolating: true,
  addOptions() {
    return { languageClassPrefix: "language-" };
  },
  addAttributes() {
    return {
      language: { default: null, rendered: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: "pre",
        preserveWhitespace: "full",
        getContent: (dom: any, schema: Schema) =>
          splitTextToLines(schema, (dom as HTMLElement).textContent || ""),
      },
    ];
  },
  renderHTML() {
    return ["pre", ["code", 0]];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          const lines: string[] = [];
          node.forEach((line) => lines.push(line.textContent));
          state.write("```" + (node.attrs.language || "") + "\n");
          state.text(lines.join("\n"), false);
          state.ensureNewLine();
          state.write("```");
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

export const CodeBlockLines = Extension.create({
  name: "codeBlockLines",
  addExtensions() {
    return [CodeLine, CodeBlock];
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^```([a-zA-Z0-9+#-]*)?\s?$/,
        handler: ({ state, range, match }) => {
          const { schema, tr } = state;
          const codeBlock = schema.nodes.codeBlock;
          const codeLine = schema.nodes.codeLine;
          const $start = state.doc.resolve(range.from);
          if (
            !$start
              .node(-1)
              .canReplaceWith($start.index(-1), $start.indexAfter(-1), codeBlock)
          ) {
            return null;
          }
          const language = match[1] || null;
          tr.delete(range.from, range.to);
          const $p = tr.doc.resolve(range.from);
          const from = $p.before();
          const to = $p.after();
          tr.replaceRangeWith(
            from,
            to,
            codeBlock.create(language ? { language } : null, codeLine.create())
          );
          tr.setSelection(TextSelection.create(tr.doc, from + 2));
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    const inCode = (editor: any) => editor.state.selection.$head.parent.type.name === "codeLine";
    return {
      Enter: ({ editor }) => {
        if (!inCode(editor)) return false;
        return editor.chain().command(({ tr, state, dispatch }) => {
          const { $from } = state.selection;
          if (dispatch) {
            tr.split($from.pos, 1, [{ type: state.schema.nodes.codeLine }]);
            dispatch(tr.scrollIntoView());
          }
          return true;
        }).run();
      },
      Backspace: ({ editor }) => {
        const { state } = editor;
        const { $head, empty } = state.selection;
        if (!empty || $head.parent.type.name !== "codeLine") return false;
        if ($head.parentOffset !== 0) return false;
        const cb = $head.node(-1);
        const isFirstLine = $head.index(-1) === 0;
        if (!isFirstLine) return false;
        if (cb.childCount === 1 && cb.firstChild?.content.size === 0) {
          return editor.commands.command(({ tr, dispatch }) => {
            if (dispatch) {
              const para = state.schema.nodes.paragraph.create();
              const from = $head.before(-1);
              tr.replaceWith(from, from + cb.nodeSize, para);
              tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1)));
              dispatch(tr.scrollIntoView());
            }
            return true;
          });
        }
        return false;
      },
      "Mod-Enter": ({ editor }) => exitCode(editor),
      "Shift-Enter": ({ editor }) => exitCode(editor),
      ArrowDown: ({ editor }) => {
        const { state } = editor;
        const { $head, empty } = state.selection;
        if (!empty || $head.parent.type.name !== "codeLine") return false;
        const isLastLine = $head.index(-1) === $head.node(-1).childCount - 1;
        if (!isLastLine) return false;
        if (state.doc.resolve($head.after(-1)).nodeAfter) return false;
        return exitCode(editor);
      },
      Tab: ({ editor }) => {
        if (!inCode(editor)) return false;
        return editor.commands.insertContent("  ");
      },
    };
  },
});

function exitCode(editor: any): boolean {
  const { state } = editor;
  const { $head } = state.selection;
  if ($head.parent.type.name !== "codeLine") return false;
  const after = $head.after(-1);
  return editor.commands.command(({ tr, dispatch }: any) => {
    if (dispatch) {
      const para = state.schema.nodes.paragraph.create();
      tr.insert(after, para);
      tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
      dispatch(tr.scrollIntoView());
    }
    return true;
  });
}

export default CodeBlockLines;
