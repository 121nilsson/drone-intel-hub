import { createContext, useContext } from "react";

// The loaded dispatch snapshot can outlive a deletion. Keep all removed sizes hidden
// across gallery, overview and event panels until the dossier is closed.
export const RemovedImages = createContext<{
  hidden: ReadonlySet<string>;
  onRemoved: (asset: string) => void;
}>({ hidden: new Set(), onRemoved: () => {} });

export const useRemovedImages = () => useContext(RemovedImages);
