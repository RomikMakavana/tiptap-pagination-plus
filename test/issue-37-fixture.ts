
import { Editor, Node } from "@tiptap/core";
import { PaginationPlus } from "../src/index";


const Document = Node.create({ name: "doc", topNode: true, content: "block+" });
const Paragraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  parseHTML() {
    return [{ tag: "p" }];
  },
  renderHTML() {
    return ["p", 0];
  },
});
const Text = Node.create({ name: "text", group: "inline" });
// Minimal document schema (the package itself only depends on @tiptap/core).
const HardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  parseHTML() {
    return [{ tag: "br" }];
  },
  renderHTML() {
    return ["br"];
  },
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function createEditor() {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [Document, Paragraph, Text, HardBreak, PaginationPlus.configure({})],
    content: "<p>hello</p>",
  });
  return { editor, element };
}

const paragraphs = (count: number) =>
  Array.from({ length: count }, (_, i) => "<p>para " + i + "</p>").join("");

(window as any).issue37 = {
  async unmountedDispatch() {
    const { editor } = createEditor();
    await wait(300);
    editor.unmount();
    let error: string | null = null;
    try {
      editor.view.dispatch(editor.state.tr.insertText("x"));
    } catch (e: any) {
      error = e.message;
    }
    const text = editor.state.doc.textContent;
    editor.destroy();
    return { error, text };
  },

  async unmountedDispatchKeepsDecorationsMapped() {
    const { editor } = createEditor();
    await wait(300);
    const before = editor.state.doc.content.size;
    editor.unmount();
    let error: string | null = null;
    try {
      // Insert at the start so existing decoration positions have to shift.
      editor.view.dispatch(editor.state.tr.insertText("prefix ", 1));
      editor.view.dispatch(editor.state.tr.insertText("!", editor.state.doc.content.size - 1));
    } catch (e: any) {
      error = e.message;
    }
    const grew = editor.state.doc.content.size > before;
    editor.destroy();
    return { error, grew };
  },

  async remountStillPaginates() {
    const { editor } = createEditor();
    await wait(300);
    editor.unmount();
    try {
      editor.view.dispatch(editor.state.tr.insertText("x"));
    } catch {
      // The unmounted dispatch itself is asserted separately.
    }
    const target = document.createElement("div");
    document.body.appendChild(target);
    editor.mount(target);
    await wait(100);
    editor.commands.insertContent(paragraphs(200));
    await wait(1000);
    const breaks = target.querySelectorAll(".rm-page-break").length;
    editor.destroy();
    return { breaks };
  },

  async mountedDispatchStillPaginates() {
    const { editor, element } = createEditor();
    await wait(300);
    let error: string | null = null;
    try {
      editor.commands.insertContent(paragraphs(200));
    } catch (e: any) {
      error = e.message;
    }
    await wait(1000);
    const breaks = element.querySelectorAll(".rm-page-break").length;
    editor.destroy();
    return { error, breaks };
  },
};
