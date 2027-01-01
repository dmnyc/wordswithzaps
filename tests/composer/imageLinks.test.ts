import { describe, expect, it } from "vitest";
import { attachableLinks, withoutLink } from "../../src/composer/imageLinks";
import { getStagedImages, removeStagedImages, stageLinkedImage, MAX_IMAGES } from "../../src/composer/stagedImages";
import { imetaTag } from "../../src/nostr/moveCardPost";
import { uploadStagedImages } from "../../src/nostr/postImages";

const A = "https://image.nostr.build/a.jpg";
const B = "https://blossom.band/b.png?x=1";

describe("pasted image and video links", () => {
  it("are offered wherever they are, repeats included", () => {
    expect(attachableLinks(`look\n${A}\n  ${B} ${A}  `)).toEqual([A, B, A]);
    expect(attachableLinks(`see ${A} or https://x.com/a.mp4 now`)).toEqual([A, "https://x.com/a.mp4"]);
    const others = ["https://github.com/a/b", "http://x.com/a.jpg", ""];
    expect(attachableLinks(others.join("\n"))).toEqual([]);
  });

  it("leave the text one at a time, without leaving gaps", () => {
    expect(withoutLink(`hi\n${A}\nbye`, A)).toBe("hi\nbye");
    expect(withoutLink(`hi\n\n${A}\n\nbye`, A)).toBe("hi\n\nbye");
    expect(withoutLink(`${A} ${B}`, A)).toBe(B);
    expect(withoutLink(`${A}\n${A}`, A)).toBe(A);
    expect(withoutLink(`${A}\n`, A)).toBe("");
    expect(withoutLink(`see ${A} now`, A)).toBe("see now");
    expect(withoutLink(`see ${A}`, A)).toBe("see");
    expect(withoutLink(`${A} now`, A)).toBe("now");
    expect(withoutLink("see", A)).toBeNull();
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
