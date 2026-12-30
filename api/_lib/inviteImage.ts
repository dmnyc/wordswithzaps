/** The picture in an invite link's preview: the site's tiles over two lines of text. */
import { ImageResponse } from "@vercel/og";
import { createElement as h } from "react";

const WIDTH = 1200;
const HEIGHT = 630;

/** Rough width of a name in ems: CJK and emoji are about twice a Latin letter. */
function emsOf(name: string): number {
  let ems = 0;
  for (const char of name) ems += char.codePointAt(0)! > 0x2e7f ? 1.1 : 0.62;
  return ems;
}

/** Names stay on one line: long ones get smaller, then end in "…". */
export function nameSize(name: string): number {
  return Math.round(Math.max(44, Math.min(76, 1080 / emsOf(name))));
}

/** `name` is who sent the invite, or null for `/with`, where people make one. */
export function inviteImage(name: string | null, background: string, font: ArrayBuffer): ImageResponse {
  const [title, text] = name === null
    ? ["Invite a friend", "to play with you"]
    : [name, "invited you to play"];
  const line = { display: "block", maxWidth: 1080, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
  return new ImageResponse(
    h(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          // Under the tiles, which are part of the background.
          paddingTop: 366,
          fontFamily: "Space Grotesk",
          backgroundImage: `url(${background})`,
          backgroundSize: `${WIDTH}px ${HEIGHT}px`,
        },
      },
      h("div", { style: { ...line, fontSize: nameSize(title), lineHeight: 1.3, color: "#ffcc00" } }, title),
      h("div", { style: { ...line, fontSize: 46, lineHeight: 1.3, color: "#ffffff" } }, text),
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: [{ name: "Space Grotesk", data: font, weight: 700, style: "normal" }],
    },
  );
}
