import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Menu, Plus, Search, X, Radar } from "lucide-react";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { buttonClass } from "@/shared/ui/button-class";
import { CommandSearch } from "@/shared/ui/command-search";
import { ThemeToggle } from "./theme";
import { DesktopNav, MobileNav } from "@/shared/ui/main-nav";
import { MobileDrawer } from "@/shared/ui/mobile-drawer";
import { Btn } from "@/shared/ui/primitives";
import { cn } from "@/lib/utils";

const shellWidth = "mx-auto w-[calc(100%-28px)] max-w-[85rem] sm:w-[94%]";

export function AppShell({ children }: { children: ReactNode }) {
  const svc = useServices();
  const attached = useAttached();
  const [cmd, setCmd] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setDrawer(false);
        setCmd((v) => !v);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  return (
    <div className="min-h-screen [--app-header-height:61px] sm:[--app-header-height:67px]">
      <header className="app-header sticky top-0 z-40 h-(--app-header-height) border-b border-border bg-card">
        <div className={cn(shellWidth, "flex h-full items-center gap-2 lg:gap-6 xl:gap-8")}>
          <Link
            to="/"
            activeOptions={{ exact: true }}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-sm font-bold tracking-[0.055em] text-foreground max-[360px]:text-xs sm:gap-2.5 sm:text-base lg:border-r lg:border-border lg:pr-5"
          >
            <Radar className="size-5 shrink-0 text-primary sm:size-[26px]" aria-hidden />
            <span>
              DRONE<span className="text-primary">//</span>INT
            </span>
          </Link>
          <DesktopNav />
          <div className="ml-auto flex shrink-0 items-center gap-1 max-[360px]:gap-0 sm:gap-2">
            <CommandSearch
              open={cmd}
              onOpenChange={setCmd}
              trigger={
                <button
                  type="button"
                  aria-label="Search"
                  aria-keyshortcuts="Control+K Meta+K"
                  className={buttonClass({
                    size: "icon",
                    variant: "quiet",
                    className:
                      "size-(--control) gap-2 rounded-md pointer-coarse:size-11 lg:w-[clamp(7.5rem,12.5vw,10.625rem)] lg:justify-start lg:border lg:border-input lg:bg-muted lg:px-2.5 lg:font-sans lg:text-[13px]",
                  })}
                >
                  <Search className="size-4 shrink-0" aria-hidden />
                  <span className="hidden lg:inline">Search</span>
                  <kbd
                    className="ml-auto hidden rounded-sm border border-border bg-card px-1.5 py-0.5 text-2xs leading-none xl:inline"
                    aria-hidden
                  >
                    ⌘ K
                  </kbd>
                </button>
              }
            />
            <ThemeToggle iconOnly />
            <Link
              to="/intake"
              search={{ paste: "1" }}
              aria-label="Ingest"
              className={buttonClass({
                className:
                  "justify-center whitespace-nowrap rounded-md px-2.5 max-[360px]:size-(--control) max-[360px]:p-0 max-[360px]:pointer-coarse:size-11 sm:px-3",
              })}
            >
              <Plus className="size-4" aria-hidden />{" "}
              <span className="max-[360px]:hidden">Ingest</span>
            </Link>
            <MobileDrawer
              open={drawer}
              onOpenChange={setDrawer}
              title="Menu"
              trigger={
                <button
                  type="button"
                  className={buttonClass({
                    size: "icon",
                    variant: "quiet",
                    className: "size-(--control) rounded-md pointer-coarse:size-11 lg:hidden",
                  })}
                  aria-label="Open menu"
                >
                  <Menu className="size-5" aria-hidden />
                </button>
              }
            >
              <Btn
                variant="ghost"
                onClick={() => {
                  setDrawer(false);
                  setCmd(true);
                }}
              >
                <Search className="size-4" aria-hidden /> Search
              </Btn>
              <MobileNav onNavigate={() => setDrawer(false)} />
            </MobileDrawer>
          </div>
        </div>
      </header>
      {svc.storageWarning && (
        <div role="status" className="border-b border-warning/40 bg-warning/10">
          <div className={cn(shellWidth, "flex items-start gap-3 py-2 text-xs")}>
            <span className="font-mono uppercase tracking-wider text-warning">Storage</span>
            <span className="flex-1 text-foreground/90">{svc.storageWarning}</span>
            <Btn
              onClick={svc.clearStorageWarning}
              size="icon"
              variant="quiet"
              aria-label="Dismiss storage warning"
            >
              <X className="h-3.5 w-3.5" />
            </Btn>
          </div>
        </div>
      )}
      {svc.storageError && !attached ? (
        <section role="alert" className="mx-auto max-w-2xl px-4 py-16">
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6">
            <h1 className="text-lg font-semibold tracking-tight text-destructive">
              Catalog unavailable
            </h1>
            <p className="mt-3 text-sm text-muted-foreground">{svc.storageError}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Btn variant="ghost" onClick={() => window.location.reload()}>
                Reload
              </Btn>
              <Btn variant="danger" onClick={() => void svc.continueInBrowser()}>
                Continue in this browser
              </Btn>
            </div>
          </div>
        </section>
      ) : (
        // overflow-x-clip is the safety net: one wide element cannot make the whole page wider,
        // which on a phone widens the layout the fixed menu is placed in and pushes it off screen.
        // Clip, unlike hidden, makes no scroll container, so the sticky bars inside still stick.
        <main className={cn(shellWidth, "min-w-0 overflow-x-clip py-6 sm:py-7")}>{children}</main>
      )}
    </div>
  );
}
