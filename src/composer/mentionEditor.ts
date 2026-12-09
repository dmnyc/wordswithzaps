/**
 * The reply box's editor: a contenteditable where a picked @mention is an
 * atomic pill, as the composer spec in editor-matrix asks
 * (docs/composer-component.md, the editor layer). Ported from Sidecar's
 * createMentionEditor (composer-core.js), the reference the spec's cases run
 * against, keeping its editing rules and leaving out what a game reply has no
 * use for (attachments, link offers, the name-search ask).
 *
 * A pill is a `contentEditable=false` span holding its `nostr:npub…` address;
 * it can be deleted, undone and copied whole, but never typed into or split.
 * The text the app saves and publishes is `serializeEditor()`: plain text with
 * each pill written as its address, and a space after a pill whenever the next
 * character would otherwise run into the key.
 *
 * React renders the element empty and never touches its children; this owns
 * them.
 */
import { nip19 } from "nostr-tools";

// ---- reading the editor ----

// A PILL THAT STARTS A LINE GETS AN ANCHOR IN FRONT OF IT: a zero-width space in a text
// node of its own. Chrome has no caret position in front of a non-editable span with
// nothing editable before it on its line; the anchor is that position. Never saved.
const PILL_ANCHOR = "\u200B";
const isPill = (n: Node | null | undefined): n is HTMLElement =>
  !!n && n.nodeType === Node.ELEMENT_NODE && !!(n as HTMLElement).dataset?.bech32;
const isAnchor = (n: Node | null | undefined): n is Text =>
  !!n &&
  n.nodeType === Node.TEXT_NODE &&
  !!n.textContent &&
  !n.textContent.replace(/\u200B/g, "");

// A line break is a <br>, or (Shift+Enter in a pre-wrap editor, in Chrome) a "\n" at the end
// of a text node.
const endsLine = (n: Node | null | undefined): n is Text =>
  !!n && n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").endsWith("\n");

/** The line break just before `n` (skipping empty text), as a range, or null. */
function breakBefore(n: Node): Range | null {
  let prev = n.previousSibling;
  while (prev && prev.nodeType === Node.TEXT_NODE && !prev.textContent) prev = prev.previousSibling;
  if (!prev) return null;
  const r = document.createRange();
  if (prev.nodeName === "BR") {
    r.selectNode(prev);
    return r;
  }
  if (endsLine(prev)) {
    const len = prev.textContent!.length;
    r.setStart(prev, len - 1);
    r.setEnd(prev, len);
    return r;
  }
  return null;
}

/** The line break right after the caret, as a range, when the line it ends starts with a pill. */
function breakAheadOfPill(node: Node, off: number): Range | null {
  const r = document.createRange();
  let after: Node | null;
  if (node.nodeType === Node.TEXT_NODE && off < (node.textContent ?? "").length) {
    const text = node.textContent ?? "";
    if (text[off] !== "\n" || off !== text.length - 1) return null;
    r.setStart(node, off);
    r.setEnd(node, off + 1);
    after = node.nextSibling;
  } else {
    const next: Node | null =
      node.nodeType === Node.TEXT_NODE ? node.nextSibling : node.childNodes[off] || null;
    if (next?.nodeName === "BR") r.selectNode(next);
    else if (next?.nodeType === Node.TEXT_NODE && next.textContent === "\n") {
      r.setStart(next, 0);
      r.setEnd(next, 1);
    } else return null;
    after = next.nextSibling;
  }
  while (isInvisible(after)) after = after.nextSibling;
  return isPill(after) ? r : null;
}

export function anchorPills(el: HTMLElement) {
  el.querySelectorAll<HTMLElement>("[data-bech32]").forEach((pill) => {
    let prev = pill.previousSibling;
    // An empty text node is not something a caret can stand on either.
    while (prev && prev.nodeType === Node.TEXT_NODE && !prev.textContent) {
      const p = prev.previousSibling;
      prev.remove();
      prev = p;
    }
    if (prev && prev.nodeName !== "BR" && !isPill(prev) && !endsLine(prev)) return;
    if (isAnchor(prev)) return;
    pill.before(document.createTextNode(PILL_ANCHOR));
  });
}

// Nothing a person can see: an anchor, or an empty text node Chrome leaves behind after
// deleting the space beside a pill (the caret then sits on the editor itself, past it).
const isInvisible = (n: Node | null | undefined): n is Text =>
  !!n && n.nodeType === Node.TEXT_NODE && !(n.textContent ?? "").replace(/\u200B/g, "");

// A MENTION ENDS WHERE ITS KEY ENDS: a letter or digit right after a pill would read as
// more of the key, so it is set off by a space.
const JOINS_A_KEY = /^[\p{L}\p{N}_]/u;

function pillAhead(node: Node, off: number): HTMLElement | null {
  let next: Node | null;
  if (node.nodeType === Node.TEXT_NODE) {
    if ((node.textContent ?? "").slice(off).replace(/\u200B/g, "")) return null;
    next = node.nextSibling;
  } else next = node.childNodes[off] || null;
  while (isInvisible(next)) next = next.nextSibling;
  return isPill(next) ? next : null;
}

function pillBehind(node: Node, off: number): HTMLElement | null {
  let prev: Node | null;
  if (node.nodeType === Node.TEXT_NODE) {
    if ((node.textContent ?? "").slice(0, off).replace(/\u200B/g, "")) return null;
    prev = node.previousSibling;
  } else prev = off > 0 ? node.childNodes[off - 1] : null;
  while (isInvisible(prev)) prev = prev.previousSibling;
  return isPill(prev) ? prev : null;
}

/** The editor (or a copied piece of it) as the plain text a note carries. */
export function serializeEditor(el: Node): string {
  let out = "";
  let afterPill = false;
  const put = (s: string) => {
    if (!s) return;
    if (afterPill && JOINS_A_KEY.test(s)) out += " ";
    afterPill = false;
    out += s;
  };
  // A <br> that ends its block only holds the line open; each non-empty block is a line.
  let started = false;
  let lineStart = true;
  let afterBlock = false;
  const endBlock = () => {
    if (afterBlock) {
      out += "\n";
      afterBlock = false;
      afterPill = false;
      lineStart = true;
    }
  };
  const isBlockEl = (n: Node | null): boolean =>
    !!n && n.nodeType === Node.ELEMENT_NODE && (n.nodeName === "DIV" || n.nodeName === "P");
  const hasContent = (n: Node): boolean => {
    if (n.nodeType === Node.TEXT_NODE) return !!(n.textContent ?? "").replace(/\u200B/g, "");
    if (n.nodeType !== Node.ELEMENT_NODE) return false;
    if (n.nodeName === "BR" || isPill(n)) return true;
    for (let c = n.firstChild; c; c = c.nextSibling) if (hasContent(c)) return true;
    return false;
  };
  const holdsLineOpen = (br: Node) => {
    for (let cur: Node | null = br; cur && cur !== el; cur = cur.parentNode) {
      let next = cur.nextSibling;
      while (next && !hasContent(next)) next = next.nextSibling;
      if (next) return false;
      if (isBlockEl(cur.parentNode)) return true;
    }
    return true;
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const s = (node.textContent ?? "").replace(/\u200B/g, "").replace(/\u00a0/g, " ");
      if (s) {
        endBlock();
        started = true;
        lineStart = s.endsWith("\n");
      }
      put(s);
    } else if (node.nodeName === "BR") {
      endBlock();
      started = true;
      if (!holdsLineOpen(node)) {
        put("\n");
        lineStart = true;
      }
    } else if (isPill(node)) {
      endBlock();
      started = true;
      lineStart = false;
      put(node.dataset.bech32 ?? "");
      afterPill = true;
    } else {
      const isBlock = isBlockEl(node);
      if (isBlock && !hasContent(node)) return;
      if (isBlock) afterBlock = false;
      if (isBlock && started && !lineStart) {
        out += "\n";
        afterPill = false;
        lineStart = true;
      }
      node.childNodes.forEach(walk);
      if (isBlock) {
        started = true;
        lineStart = false;
        afterBlock = true;
      }
    }
  };
  el.childNodes.forEach(walk);
  return out;
}

/** The longest start of a bech32 run that decodes (a word run onto a key is cut off). */
function readRef(code: string): { code: string; pubkey: string } | null {
  const floor = Math.min(code.length, code.indexOf("1") + 1 + 6);
  for (let end = code.length; end >= floor; end--) {
    try {
      const d = nip19.decode(code.slice(0, end));
      if (d.type === "npub") return { code: code.slice(0, end), pubkey: d.data };
      if (d.type === "nprofile") return { code: code.slice(0, end), pubkey: d.data.pubkey };
      return null;
    } catch {
      // shorter
    }
  }
  return null;
}

// ---- what a clipboard or a drop holds, as text ----

/** HTML read for its words only: blocks are lines, paragraphs set off by a blank line. */
export function textFromHtml(html: string): string {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  } catch {
    return "";
  }
  doc.querySelectorAll("script, style, head, template, noscript").forEach((n) => n.remove());
  const BLOCK =
    /^(P|DIV|LI|H[1-6]|TR|BLOCKQUOTE|PRE|UL|OL|TABLE|SECTION|ARTICLE|HEADER|FOOTER|DT|DD|FIGURE|FIGCAPTION|HR)$/;
  let out = "";
  const newline = () => {
    if (out && !out.endsWith("\n")) out += "\n";
  };
  const blankLine = () => {
    if (!out) return;
    newline();
    if (!out.endsWith("\n\n")) out += "\n";
  };
  const walk = (node: Node, pre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      let t = node.textContent ?? "";
      if (!pre) {
        t = t.replace(/[\t\n\r ]+/g, " ");
        if (out.endsWith("\n") || out.endsWith(" ") || out.endsWith("\t") || !out) t = t.replace(/^ /, "");
      }
      out += t.replace(/\u00a0/g, " ");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.nodeName;
    if (tag === "BR") {
      out += "\n";
      return;
    }
    if (tag === "TD" || tag === "TH") {
      if ((node as Element).previousElementSibling) out = out.replace(/ $/, "") + "\t";
      node.childNodes.forEach((c) => walk(c, pre));
      return;
    }
    const block = BLOCK.test(tag);
    const para = tag === "P";
    if (block) {
      out = out.replace(/ $/, "");
      if (para) blankLine();
      else newline();
    }
    node.childNodes.forEach((c) => walk(c, pre || tag === "PRE"));
    if (block) {
      out = out.replace(/ $/, "");
      if (para) blankLine();
      else newline();
    }
  };
  walk(doc.body || doc.documentElement, false);
  return out.replace(/^\n+|\n+$/g, "");
}

function transferText(dt: DataTransfer | null): string {
  if (!dt) return "";
  const plain = dt.getData("text/plain");
  if (plain) return plain;
  const html = dt.getData("text/html");
  return html ? textFromHtml(html) : "";
}

const TEXT_FILE_MAX = 1024 * 1024;
const isTextFile = (f: File) =>
  /\.(txt|md|markdown)$/i.test(f.name || "") || /^text\/(plain|markdown|x-markdown)$/i.test(f.type || "");

async function readTextFiles(files: File[]) {
  const texts: string[] = [];
  const refused: File[] = [];
  for (const f of files) {
    if (!isTextFile(f)) continue;
    if (f.size > TEXT_FILE_MAX) {
      refused.push(f);
      continue;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
      texts.push(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, ""));
    } catch {
      refused.push(f);
    }
  }
  return { text: texts.filter(Boolean).join("\n\n"), refused };
}

// ---- the editor ----

export interface MentionPick {
  pubkey: string;
  name: string;
}

export interface MentionEditorOptions {
  placeholder: string;
  /** The text changed (as it would be saved and published). */
  onChange: (text: string) => void;
  /** The `@word` being typed at the caret, or null when there is none. */
  onQuery: (query: string | null) => void;
  /** Whether the suggestion list is open (its keys are the list's then). */
  isMenuOpen: () => boolean;
  /** A name for a pill, if known now; otherwise `loadName` is asked. */
  nameFor: (pubkey: string) => string | null;
  loadName: (pubkey: string) => Promise<string | null>;
  /** One line for the person, such as a dropped file that could not be read. */
  onNotice?: (message: string) => void;
}

export interface MentionEditor {
  getText: () => string;
  setText: (text: string) => void;
  /** Put a picked person in place of the `@word` at the caret. */
  pick: (who: MentionPick) => boolean;
  /** Text (an emoji) at the caret, or where the caret last was before a picker took focus. */
  insertText: (text: string) => void;
  focus: () => void;
  setDisabled: (disabled: boolean) => void;
  setPlaceholder: (placeholder: string) => void;
  destroy: () => void;
}

const shortNpub = (pubkey: string) => {
  const npub = nip19.npubEncode(pubkey);
  return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
};

export function createMentionEditor(
  editor: HTMLElement,
  opts: MentionEditorOptions,
): MentionEditor {
  editor.contentEditable = "true";
  editor.classList.add("is-empty");
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-multiline", "true");
  const setPlaceholder = (ph: string) => {
    editor.dataset.placeholder = ph;
    editor.setAttribute("aria-label", ph);
    editor.setAttribute("aria-placeholder", ph);
  };
  setPlaceholder(opts.placeholder);
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof HTMLElementEventMap>(
    type: K,
    fn: (e: HTMLElementEventMap[K]) => void,
    capture = false,
  ) => {
    editor.addEventListener(type, fn, capture);
    cleanups.push(() => editor.removeEventListener(type, fn, capture));
  };

  const makePill = (pubkey: string, bech32: string) => {
    const pill = document.createElement("span");
    pill.className = "mention-pill";
    pill.contentEditable = "false";
    pill.dataset.bech32 = bech32;
    const known = opts.nameFor(pubkey);
    pill.textContent = "@" + (known || shortNpub(pubkey));
    if (!known) {
      opts
        .loadName(pubkey)
        .then((name) => {
          if (name) pill.textContent = "@" + name;
        })
        .catch(() => {});
    }
    return pill;
  };

  /** Rebuild the editor from saved text: `nostr:npub…` becomes a pill again. */
  function hydrate(target: HTMLElement, text: string, holdLastLine = true) {
    target.innerHTML = "";
    const appendText = (s: string) => {
      const lines = s.split("\n");
      lines.forEach((line, i) => {
        if (line) target.appendChild(document.createTextNode(line));
        if (i < lines.length - 1) target.appendChild(document.createElement("br"));
      });
    };
    const mentionRe = /nostr:(npub1[0-9a-z]+|nprofile1[0-9a-z]+)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = mentionRe.exec(text)) !== null) {
      const ref = readRef(m[1]);
      if (!ref) continue;
      if (m.index > last) appendText(text.slice(last, m.index));
      mentionRe.lastIndex = m.index + "nostr:".length + ref.code.length;
      target.appendChild(makePill(ref.pubkey, "nostr:" + ref.code));
      last = mentionRe.lastIndex;
      // The space after a mention is its separator: kept as a no-break space so the
      // browser does not collapse it; the serializer turns it back into a space.
      if (text[last] === " ") {
        target.appendChild(document.createTextNode("\u00a0"));
        last += 1;
        mentionRe.lastIndex = last;
      }
    }
    if (last < text.length) appendText(text.slice(last));
    if (holdLastLine && text.endsWith("\n")) target.appendChild(document.createElement("br"));
    anchorPills(target);
  }

  function syncEmpty() {
    // Empty means nothing at all: a space or a line break typed is something.
    const isEmpty =
      !editor.textContent &&
      !editor.querySelector("[data-bech32]") &&
      editor.querySelectorAll("br").length <= 1;
    editor.classList.toggle("is-empty", isEmpty);
    const decided = !isEmpty && (/\p{L}/u.test(editor.textContent ?? "") || !!editor.querySelector("[data-bech32]"));
    if (decided) editor.dir = "auto";
    else editor.removeAttribute("dir");
  }

  function emit() {
    anchorPills(editor);
    syncEmpty();
    opts.onChange(serializeEditor(editor));
  }

  // Where the caret was. A picker button takes focus, and the picker's search field takes
  // it again, so by the time an emoji is chosen the editor has no selection of its own.
  let lastRange: Range | null = null;
  const rememberCaret = () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    if (editor.contains(r.startContainer) && editor.contains(r.endContainer)) lastRange = r.cloneRange();
  };
  for (const type of ["keyup", "mouseup", "input", "blur"] as const) on(type, rememberCaret);

  function insertText(text: string) {
    if (!text || editor.contentEditable !== "true") return;
    editor.focus();
    let range =
      lastRange && editor.contains(lastRange.startContainer) && editor.contains(lastRange.endContainer)
        ? lastRange
        : null;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    // Never inside a pill: after it.
    const start = range.startContainer;
    const inPill = (start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement)?.closest(
      "[data-bech32]",
    );
    if (inPill && editor.contains(inPill)) {
      range.setStartAfter(inPill);
      range.collapse(true);
    }
    // A text node rather than execCommand, so the emoji goes in whole.
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    lastRange = range.cloneRange();
    emit();
  }

  function caretContext(): { node: Text; query: string } | null {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!range.collapsed) return null;
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE || !editor.contains(node)) return null;
    const before = (node.textContent ?? "").slice(0, range.startOffset);
    // The @ must start a word: a letter or digit before it is an address being typed.
    const match = before.match(/(?:^|[^\p{L}\p{N}_])@([^\s@]*)$/u);
    return match ? { node: node as Text, query: match[1] } : null;
  }

  function reportQuery() {
    const ctx = caretContext();
    opts.onQuery(ctx && ctx.query.length > 0 ? ctx.query : null);
  }

  function pick(who: MentionPick): boolean {
    const ctx = caretContext();
    const sel = window.getSelection();
    if (!ctx || !sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    const node = ctx.node;
    const offset = range.startOffset;
    // One space before the mention (none at a line start), whatever was there.
    const beforeAt = (node.textContent ?? "").slice(0, Math.max(0, offset - (ctx.query.length + 1)));
    const trimmed = beforeAt.replace(/\s+$/, "");
    range.setStart(node, trimmed.length);
    range.setEnd(node, offset);
    range.deleteContents();
    const pill = document.createElement("span");
    pill.className = "mention-pill";
    pill.contentEditable = "false";
    pill.dataset.bech32 = "nostr:" + nip19.npubEncode(who.pubkey);
    pill.textContent = "@" + who.name;
    if (trimmed.length > 0) range.insertNode(document.createTextNode(" "));
    range.collapse(false);
    range.insertNode(pill);
    const trailingSpace = document.createTextNode("\u00a0");
    range.setStartAfter(pill);
    range.insertNode(trailingSpace);
    // Inside the space's own node: anchoring may shift child indexes.
    range.setStart(trailingSpace, trailingSpace.length);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    opts.onQuery(null);
    emit();
    return true;
  }

  function insertPasted(text: string) {
    // A Windows or old Mac clipboard ends lines with \r; it would be published.
    const s = String(text || "").replace(/\r\n?/g, "\n");
    if (!/nostr:(npub1|nprofile1)/.test(s)) {
      document.execCommand("insertText", false, s);
      return;
    }
    const scratch = document.createElement("div");
    hydrate(scratch, s, false);
    scratch.querySelectorAll(".mention-pill").forEach((p) => p.setAttribute("data-pasted", ""));
    // Through insertHTML so the paste is one undo step; the marker is where the caret goes.
    document.execCommand(
      "insertHTML",
      false,
      scratch.innerHTML.replace(/\u200B/g, "") + "<span data-paste-end></span>",
    );
    const end = editor.querySelector("[data-paste-end]");
    if (end) {
      const r = document.createRange();
      r.setStartBefore(end);
      r.collapse(true);
      end.remove();
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    // insertHTML made new pills from the markup: make them atomic and name them.
    editor.querySelectorAll<HTMLElement>(".mention-pill[data-pasted]").forEach((p) => {
      p.removeAttribute("data-pasted");
      p.contentEditable = "false";
      const ref = readRef((p.dataset.bech32 ?? "").replace(/^nostr:/, ""));
      if (!ref) return;
      const known = opts.nameFor(ref.pubkey);
      if (known) p.textContent = "@" + known;
      else
        opts
          .loadName(ref.pubkey)
          .then((name) => {
            if (name) p.textContent = "@" + name;
          })
          .catch(() => {});
    });
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // Every deletion goes through the browser's own delete, so it can be undone.
  function deleteNodes(sel: Selection, first: Node, last: Node) {
    const r = document.createRange();
    r.setStartBefore(first);
    r.setEndAfter(last);
    sel.removeAllRanges();
    sel.addRange(r);
    document.execCommand("delete");
  }

  on("input", () => {
    emit();
    reportQuery();
  });

  // JOINING A LINE THAT STARTS WITH A PILL takes the line break and nothing else; and the
  // anchor is not a character anyone can see, so Delete or Backspace with only anchors
  // between the caret and a pill takes the pill.
  on("keydown", (e) => {
    if ((e.key !== "Backspace" && e.key !== "Delete") || e.isComposing || opts.isMenuOpen()) return;
    if (e.metaKey || e.ctrlKey) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const r = sel.getRangeAt(0);
    const node = r.startContainer;
    const off = r.startOffset;
    if (!editor.contains(node)) return;
    let lineBreak: Range | null = null;
    if (e.key === "Backspace") {
      // On a pill's anchor with nothing visible before the caret, or just in front of the
      // pill at the start of its line: the break before it goes, and the lines meet.
      let start: Node | null = null;
      if (isAnchor(node) && !(node.textContent ?? "").slice(0, off).replace(/\u200B/g, "")) start = node;
      else if (node.nodeType === Node.ELEMENT_NODE) {
        let at: Node | null = node.childNodes[off] || null;
        while (isInvisible(at)) at = at.nextSibling;
        if (isPill(at)) start = node.childNodes[off];
      }
      if (start) lineBreak = breakBefore(start);
    } else {
      lineBreak = breakAheadOfPill(node, off);
    }
    if (!lineBreak) {
      const pill = e.key === "Delete" ? pillAhead(node, off) : pillBehind(node, off);
      if (!pill) return;
      e.preventDefault();
      deleteNodes(sel, pill, pill);
      return;
    }
    e.preventDefault();
    sel.removeAllRanges();
    sel.addRange(lineBreak);
    document.execCommand("delete");
  });

  // A WORD TYPED AGAINST A PILL GETS ITS SPACE AS IT IS TYPED, in the same undo step.
  on("beforeinput", (e) => {
    if (e.inputType !== "insertText" || e.isComposing || !e.data || !JOINS_A_KEY.test(e.data)) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const node = sel.anchorNode;
    if (!node || !editor.contains(node) || !pillBehind(node, sel.anchorOffset)) return;
    e.preventDefault();
    document.execCommand("insertText", false, "\u00a0" + e.data);
  });

  // A LINE BREAK IS AN UNDO STEP OF ITS OWN: setting the selection again closes the
  // browser's typing group, before the break and after it.
  const closeTyping = () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !editor.contains(sel.anchorNode)) return;
    const r = sel.getRangeAt(0).cloneRange();
    sel.removeAllRanges();
    sel.addRange(r);
  };
  const isBreak = (e: InputEvent) =>
    !e.isComposing && (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak");
  on("beforeinput", (e) => {
    if (isBreak(e)) closeTyping();
  });
  on("input", (e) => {
    if (e instanceof InputEvent && isBreak(e)) closeTyping();
  });

  // THE ARROW KEYS STEP OVER WHAT CANNOT BE SEEN: a move that crossed only anchors moves again.
  on("keydown", (e) => {
    if (
      (e.key !== "ArrowLeft" && e.key !== "ArrowRight") ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.isComposing ||
      opts.isMenuOpen()
    )
      return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || typeof sel.modify !== "function") return;
    if (!sel.isCollapsed && !e.shiftKey) return;
    e.preventDefault();
    const alter = e.shiftKey ? "extend" : "move";
    const side = e.key === "ArrowLeft" ? "left" : "right";
    for (let i = 0; i < 4; i++) {
      const fromNode = sel.focusNode;
      const fromOff = sel.focusOffset;
      sel.modify(alter, side, "character");
      if (!fromNode || !sel.focusNode) break;
      if (sel.focusNode === fromNode && sel.focusOffset === fromOff) break;
      const crossed = document.createRange();
      crossed.setStart(fromNode, fromOff);
      crossed.collapse(true);
      if (crossed.comparePoint(sel.focusNode, sel.focusOffset) < 0) crossed.setStart(sel.focusNode, sel.focusOffset);
      else crossed.setEnd(sel.focusNode, sel.focusOffset);
      const bit = crossed.cloneContents();
      const onlyAnchors = !bit.querySelector("*") && !!bit.textContent && !bit.textContent.replace(/\u200B/g, "");
      if (!onlyAnchors) break;
    }
  });

  // A CLICK ON A PILL PUTS THE CARET BESIDE IT, on the side clicked.
  on("mousedown", (e) => {
    const target = e.target as Element | null;
    const pill = target?.closest?.("[data-bech32]");
    if (!pill || !editor.contains(pill) || e.button !== 0 || e.shiftKey) return;
    e.preventDefault();
    editor.focus();
    const box = pill.getBoundingClientRect();
    const r = document.createRange();
    if (e.clientX - box.left < box.width / 2) r.setStartBefore(pill);
    else r.setStartAfter(pill);
    r.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  });

  // THE CARET NEVER STANDS INSIDE A PILL (Firefox puts it there), nor between two line
  // blocks in the editor itself.
  let lastPress: { x: number; at: number } | null = null;
  on(
    "pointerdown",
    (e) => {
      lastPress = { x: e.clientX, at: Date.now() };
    },
    true,
  );
  const caretOutOfPill = () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const node = sel.anchorNode;
    if (node === editor) {
      const kids = editor.childNodes;
      const isLine = (n: Node | undefined) =>
        !!n && n.nodeType === Node.ELEMENT_NODE && (n.nodeName === "DIV" || n.nodeName === "P");
      const before = kids[sel.anchorOffset - 1];
      const after = kids[sel.anchorOffset];
      const r = document.createRange();
      if (isLine(before)) {
        const last = before.lastChild;
        if (last && last.nodeName === "BR") r.setStartBefore(last);
        else r.setStart(before, before.childNodes.length);
      } else if (!before && isLine(after)) r.setStart(after, 0);
      else return;
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    const el = node && (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement);
    const pill = el?.closest?.("[data-bech32]");
    if (!pill || !editor.contains(pill) || !node) return;
    let before: boolean;
    if (lastPress && Date.now() - lastPress.at < 500) {
      const box = pill.getBoundingClientRect();
      before = lastPress.x < box.left + box.width / 2;
    } else {
      const ahead = document.createRange();
      ahead.setStart(pill, 0);
      ahead.setEnd(node, sel.anchorOffset);
      before = !ahead.toString();
    }
    const r = document.createRange();
    if (before) r.setStartBefore(pill);
    else r.setStartAfter(pill);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  };
  document.addEventListener("selectionchange", caretOutOfPill);
  cleanups.push(() => document.removeEventListener("selectionchange", caretOutOfPill));

  // COPY AND CUT CARRY A MENTION AS ITS ADDRESS, so pasting it back mentions the person.
  const copySelection = (e: ClipboardEvent, cut: boolean) => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    if (!editor.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    const box = document.createElement("div");
    box.append(sel.getRangeAt(0).cloneContents());
    e.preventDefault();
    e.clipboardData?.setData("text/plain", serializeEditor(box));
    if (cut) document.execCommand("delete");
  };
  on("copy", (e) => copySelection(e, false));
  on("cut", (e) => copySelection(e, true));

  // PASTE AND DROP ARE TEXT: no fonts, colors, links or inline pictures come in.
  on("paste", (e) => {
    e.preventDefault();
    const text = transferText(e.clipboardData);
    if (text) insertPasted(text);
  });
  let draggingInside = false;
  on("dragstart", () => {
    draggingInside = true;
  });
  on("dragend", () => {
    draggingInside = false;
  });
  const dropPoint = (e: DragEvent): Range => {
    let at: Range | null = null;
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    if (doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) {
        at = document.createRange();
        at.setStart(p.offsetNode, p.offset);
      }
    } else if (document.caretRangeFromPoint) at = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (at && editor.contains(at.startContainer)) at.collapse(true);
    else {
      at = document.createRange();
      at.selectNodeContents(editor);
      at.collapse(false);
    }
    return at;
  };
  const placeCaret = (at: Range) => {
    editor.focus();
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(at);
  };
  on("drop", (e) => {
    if (draggingInside) {
      draggingInside = false;
      return;
    }
    e.preventDefault();
    const dt = e.dataTransfer;
    const files = [...(dt?.files ?? [])];
    if (files.length) {
      // Only text files have a place in a reply; read where they were dropped.
      if (!files.some(isTextFile)) return;
      const at = dropPoint(e);
      void readTextFiles(files).then(({ text, refused }) => {
        if (text && editor.isConnected) {
          placeCaret(editor.contains(at.startContainer) ? at : dropPoint(e));
          insertPasted(text);
        }
        if (refused.length) opts.onNotice?.(`Couldn’t load ${refused[0].name}: only plain text under 1 MB.`);
      });
      return;
    }
    const text = transferText(dt);
    if (!text) return;
    placeCaret(dropPoint(e));
    insertPasted(text);
  });

  on("blur", () => {
    window.setTimeout(() => opts.onQuery(null), 150);
  });

  return {
    getText: () => serializeEditor(editor),
    setText(text: string) {
      editor.innerHTML = "";
      if (text) hydrate(editor, text);
      syncEmpty();
    },
    pick,
    insertText,
    focus: () => editor.focus(),
    setDisabled(disabled: boolean) {
      editor.contentEditable = disabled ? "false" : "true";
      editor.setAttribute("aria-disabled", String(disabled));
    },
    setPlaceholder,
    destroy() {
      cleanups.forEach((c) => c());
    },
  };
}
