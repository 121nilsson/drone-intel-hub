import { FilterChip } from "../filters";
import { useImageBlur } from "./use-image-blur";

/** "Blur images": stored war photographs include bodies, so the default is on. */
export function ImageBlurToggle() {
  const [blur, setBlur] = useImageBlur();
  return (
    <FilterChip pressed={blur} onClick={() => setBlur(!blur)}>
      Blur images
    </FilterChip>
  );
}
