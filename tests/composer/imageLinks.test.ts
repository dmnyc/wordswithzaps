import { describe, expect, it } from "vitest";
import { attachableImageLinks, withoutImageLink } from "../../src/composer/imageLinks";
import { getStagedImages, removeStagedImages, stageLinkedImage, MAX_IMAGES } from "../../src/composer/stagedImages";
import { imetaTag } from "../../src/nostr/moveCardPost";
import { uploadStagedImages } from "../../src/nostr/postImages";

const A = "https://image.nostr.build/a.jpg";
const B = "https://blossom.band/b.png?x=1";

describe("pasted image links", () => {
  it("are offered on lines of links only, repeats included", () => {
    expect(attachableImageLinks(`look\n${A}\n  ${B} ${A}  `)).toEqual([A, B, A]);
    expect(attachableImageLinks(`see ${A} if the first dies`)).toEqual([]);
    const others = ["https://github.com/a/b", "http://x.com/a.jpg", "https://x.com/a.mp4", ""];
    expect(attachableImageLinks(others.join("\n"))).toEqual([]);
  });

  it("leave the text one at a time, and never from a sentence", () => {
    expect(withoutImageLink(`hi\n${A}\nbye`, A)).toBe("hi\nbye");
    expect(withoutImageLink(`${A} ${B}`, A)).toBe(B);
    expect(withoutImageLink(`${A}\n${A}`, A)).toBe(A);
    expect(withoutImageLink(`${A}\n`, A)).toBe("");
    expect(withoutImageLink(`see ${A}`, A)).toBeNull();
  });

  it("are posted by their link, without an upload", async () => {
    const image = { url: A, preview: A, width: 40, height: 30, name: "a.jpg", alt: "", mime: "image/jpeg" };
    expect(stageLinkedImage("d", image)).toBe(true);
    const [media] = await uploadStagedImages("d");
    expect(imetaTag(media)).toEqual(["imeta", `url ${A}`, "m image/jpeg", "dim 40x30"]);
    for (let i = 1; i < MAX_IMAGES; i++) stageLinkedImage("d", image);
    expect(stageLinkedImage("d", image)).toBe(false);
    removeStagedImages("d", getStagedImages("d").map((i) => i.id));
    expect(getStagedImages("d")).toEqual([]);
  });
});
