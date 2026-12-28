/** What is running, for the Settings page. A null was not recorded, as on a development server. */
export interface Deployment {
  /** The full hash of the commit the image was built from. */
  commit: string | null;
  /** When this container first started (ISO). A restart keeps it; a new deploy sets a new one. */
  deployedAt: string | null;
}
