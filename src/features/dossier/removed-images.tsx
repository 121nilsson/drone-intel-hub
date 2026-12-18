import { useState, type ReactNode } from "react";
import { RemovedImages } from "./use-removed-images";
export function DossierImages({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const onRemoved = (asset: string) => setHidden((h) => new Set([...h, asset]));
  return <RemovedImages.Provider value={{ hidden, onRemoved }}>{children}</RemovedImages.Provider>;
}
