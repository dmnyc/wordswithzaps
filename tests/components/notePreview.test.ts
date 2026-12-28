import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NotePreview } from "../../src/components/ShareControls";
import { MEDIA_SLOT, withMediaLine } from "../../src/nostr/moveCardPost";

const LINK = "https://www.wordswithzaps.top/g/1";
const TEXT = `I played ZAP.\n\n${LINK}`;
const IMAGE = { src: "blob:card", alt: "The board" };

const render = (props: Partial<Parameters<typeof NotePreview>[0]>) =>
  renderToStaticMarkup(
    createElement(NotePreview, { text: TEXT, authorName: "Me", gameLink: LINK, ...props }),
  );

describe("NotePreview image choice", () => {
  it("offers to remove the image while it is in the post", () => {
    const html = render({
      text: withMediaLine(TEXT, MEDIA_SLOT, LINK),
      image: IMAGE,
      onImageToggle: vi.fn(),
    });
    expect(html).toContain("blob:card");
    expect(html).toContain('aria-label="Remove snapshot"');
    expect(html).not.toContain("Add snapshot");
  });

  it("offers to put the image back once it is out", () => {
    const html = render({ onImageToggle: vi.fn() });
    expect(html).toContain("Add snapshot");
    expect(html).not.toContain("note-preview-image");
  });

  it("offers nothing while posting, or when there is no choice to make", () => {
    const withImage = withMediaLine(TEXT, MEDIA_SLOT, LINK);
    for (const html of [
      render({}),
      render({ text: withImage, image: IMAGE }),
      render({ onImageToggle: vi.fn(), uploading: true }),
      render({ text: withImage, image: IMAGE, onImageToggle: vi.fn(), uploading: true }),
    ]) {
      expect(html).not.toContain("<button");
    }
  });
});
