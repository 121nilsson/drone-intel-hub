// Node-environment files have no DOM: they skip the jest-dom matchers and the window stubs, which
// only the jsdom files (marked `// @vitest-environment jsdom`) use.
if (typeof window !== "undefined") {
  await import("@testing-library/jest-dom/vitest");

  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: () => {},
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}

export {};
