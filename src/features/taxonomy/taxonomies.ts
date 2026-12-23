/** The three taxonomies: what each answers, and the catalogue filter that lists its systems. */
export const TAXONOMIES = [
  {
    id: "propulsion",
    label: "Propulsion",
    answers: "How the whole system is driven.",
    param: "fam",
  },
  {
    id: "installation",
    label: "Platform and installation",
    answers: "The airframe, or what it is mounted on.",
    param: "inst",
  },
  {
    id: "protocol",
    label: "Radio and link protocol",
    answers: "Named links, navigation signals and jam-resistant antennas.",
    param: "proto",
  },
] as const;

export const taxonomyLabel = (taxonomy: string) =>
  TAXONOMIES.find((t) => t.id === taxonomy)?.label ?? taxonomy;
