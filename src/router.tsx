import { createRouter } from "@tanstack/react-router";
import { installRandomUuid } from "./lib/random-uuid";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  // Before any page renders. A call, not a bare import: package.json says "sideEffects": false, so
  // the build may drop a module that is imported only for its effect.
  installRandomUuid();

  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
