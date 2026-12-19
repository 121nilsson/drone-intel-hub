/** Wikidata entities in the shape `wbgetentities` returns, for the external-answers tests. */

const ref = (id: string) => ({
  mainsnak: { snaktype: "value", datavalue: { value: { "entity-type": "item", id } } },
  rank: "normal",
});

const qty = (amount: number, unit: string, extra: Record<string, unknown> = {}) => ({
  mainsnak: {
    snaktype: "value",
    datavalue: {
      value: { amount: `+${amount}`, unit: `http://www.wikidata.org/entity/${unit}` },
    },
  },
  rank: "normal",
  ...extra,
});

const entity = (
  id: string,
  label: string,
  o: {
    aliases?: string[];
    p31?: string[];
    p279?: string[];
    p176?: string[];
    figures?: Record<string, unknown[]>;
  } = {},
) => ({
  id,
  labels: { en: { language: "en", value: label } },
  aliases: { en: (o.aliases ?? []).map((value) => ({ language: "en", value })) },
  claims: {
    ...(o.p31?.length ? { P31: o.p31.map(ref) } : {}),
    ...(o.p279?.length ? { P279: o.p279.map(ref) } : {}),
    ...(o.p176?.length ? { P176: o.p176.map(ref) } : {}),
    ...(o.figures ?? {}),
  },
});

export const wd = { ref, qty, entity };
