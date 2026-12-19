import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { Segmented } from "./primitives";

type Density = "compact" | "comfortable" | "analyst";

interface DensityContextValue {
  density: Density;
  setDensity: (next: Density) => void;
}

const DensityContext = createContext<DensityContextValue | null>(null);

const STORAGE_KEY = "drone-intel-density";

export function DensityProvider({ children }: { children: ReactNode }) {
  // The first render matches the server's markup; the stored choice is applied after mount.
  // Reading storage during render would disagree with the server's HTML, and it throws where
  // site data is blocked.
  const [density, setDensityState] = useState<Density>("comfortable");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === "compact" || stored === "analyst") setDensityState(stored);
    } catch {
      // Storage unavailable: the default applies and the choice is simply not remembered.
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    document.documentElement.dataset["density"] = density;
    // Not before the stored choice is read, or the default would overwrite it.
    if (!restored) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, density);
    } catch {
      // localStorage may be unavailable (private mode); the in-memory value still applies.
    }
  }, [density, restored]);

  const value: DensityContextValue = {
    density,
    setDensity: (next) => setDensityState(next),
  };

  return <DensityContext.Provider value={value}>{children}</DensityContext.Provider>;
}

function useDensity(): DensityContextValue {
  const ctx = useContext(DensityContext);
  if (!ctx) {
    // Allow non-provider consumers (tests, isolated renders) to fall back gracefully.
    return { density: "comfortable", setDensity: () => {} };
  }
  return ctx;
}

export function DensityToggle({ className }: { className?: string }) {
  const { density, setDensity } = useDensity();
  return (
    <div className={className}>
      <Segmented<Density>
        label="Display density"
        value={density}
        onChange={setDensity}
        options={[
          { value: "compact", label: "Compact" },
          { value: "comfortable", label: "Comfortable" },
          { value: "analyst", label: "Analyst" },
        ]}
      />
    </div>
  );
}
