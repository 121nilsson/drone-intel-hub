import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { Moon, Sun } from "lucide-react";
import { buttonClass } from "./button-class";
import { Segmented } from "./primitives";

export type Theme = "dark" | "light";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (next: Theme) => void;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const STORAGE_KEY = "drone-intel-theme";

export function ThemeProvider({ children }: { children: ReactNode }) {
  // The first render matches the server's markup (dark); the stored choice is applied after
  // mount. Reading storage during render would disagree with the server's HTML, and it throws
  // where site data is blocked.
  const [theme, setThemeState] = useState<Theme>("dark");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "light") setThemeState("light");
    } catch {
      // Storage unavailable: the default applies and the choice is simply not remembered.
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("light", theme === "light");
    root.classList.toggle("dark", theme === "dark");
    // Not before the stored choice is read, or the default would overwrite it.
    if (!restored) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme, restored]);

  const value: ThemeContextValue = {
    theme,
    setTheme: (next) => setThemeState(next),
    toggle: () => setThemeState((t) => (t === "dark" ? "light" : "dark")),
  };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) return { theme: "dark", setTheme: () => {}, toggle: () => {} };
  return ctx;
}

export function ThemeToggle({
  className,
  iconOnly = false,
}: {
  className?: string;
  iconOnly?: boolean;
}) {
  const { theme, toggle } = useTheme();
  const label = theme === "dark" ? "Light mode" : "Dark mode";
  const action = `Switch to ${label.toLowerCase()}`;
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button
      type="button"
      onClick={toggle}
      className={
        iconOnly
          ? buttonClass({
              size: "icon",
              variant: "quiet",
              className: `size-(--control) rounded-md pointer-coarse:size-11 ${className ?? ""}`,
            })
          : className
      }
      aria-label={iconOnly ? action : undefined}
      aria-pressed={iconOnly ? undefined : theme === "light"}
      title={iconOnly ? action : undefined}
    >
      {iconOnly ? <Icon className="size-4" aria-hidden /> : label}
    </button>
  );
}

/** Light or dark as a two-way switch, for a settings page where both choices should be visible. */
export function ThemeChoice() {
  const { theme, setTheme } = useTheme();
  return (
    <Segmented<Theme>
      label="Theme"
      value={theme}
      onChange={setTheme}
      options={[
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ]}
    />
  );
}

export function ThemedToaster() {
  const { theme } = useTheme();
  return <Toaster position="bottom-right" theme={theme} />;
}
