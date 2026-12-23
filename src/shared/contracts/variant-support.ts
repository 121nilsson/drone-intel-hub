/** How far the archive has come in stating one suggested variant relation. */
export interface VariantSupport {
  /** The entry that would be the variant, and the one it would stand under. */
  childId: string;
  parentId: string;
  /** Independent sources that state it, and how many it takes. */
  sources: number;
  needed: number;
  /** Independent sources that state something else; one is enough to hold the relation back. */
  conflictSources: number;
}
