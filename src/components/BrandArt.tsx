import type { ImgHTMLAttributes } from "react";
import { useNewLook } from "../settings/newLook";

type BrandArtName =
  | "wwz_logo_full_horiz"
  | "wwz_logo_abbr_horiz"
  | "wwz_logo_stack"
  | "zapathon"
  | "bonus_word"
  | "victory"
  | "game_over"
  | "z-tile";

type BrandArtProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  name: BrandArtName;
};

/** The file for a piece of art, in whichever look is on. */
export function useBrandArtSrc(name: BrandArtName): string {
  return `/assets/${name}${useNewLook() ? "_gold" : ""}.svg`;
}

/** A logo or word art made of tiles. Its yellow tiles are gold in the 2.0 look. */
export function BrandArt({ name, alt = "", ...props }: BrandArtProps) {
  return <img {...props} src={useBrandArtSrc(name)} alt={alt} />;
}

export default BrandArt;
