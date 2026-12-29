import { organisationReader } from "./organisations";

/**
 * The node a page links to, by what that page knows of it. An id is resolved by `nodeFor`, so an
 * entry since merged, any record of a deal and any spelling of an organisation lead to the one shown.
 */
export const systemNodeId = (droneId: string): string => `system:${droneId}`;
export const dealNodeId = (recordId: string): string => `deal:${recordId}`;
/** `componentKey` of the part. */
export const partNodeId = (key: string): string => `part:${key}`;
/** Undefined for a name that is no one organisation ("Raytheon / Lockheed Martin", "Unknown"). */
export const organisationNodeId = (name: string): string | undefined => {
  const key = organisationReader([name])(name);
  return key ? `org:${key}` : undefined;
};
