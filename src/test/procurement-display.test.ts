import { describe, expect, it } from "vitest";
import {
  buyerCountry,
  isProductionFigure,
  presentAmount,
  procurementSource,
  splitBuyer,
  supplierCountry,
  supplierWitnesses,
} from "@/entities/procurement/display";
import { dealKind } from "@/entities/procurement/deal-kind";
import type { Procurement } from "@/entities/procurement/types";

const rec = (over: Partial<Procurement> = {}): Procurement => ({
  id: "p",
  company: "Acme",
  country: "US",
  source: "Outlet",
  createdAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("production figures are not deals", () => {
  const rate = rec({
    company: "Unknown",
    country: "RU",
    amount: "around 2,000 to 2,700 per month",
    notes: "Production rate: By mid-2025, Russian production of Geran-2s",
  });
  const deal = rec({
    amount: "$464.8 million",
    currency: "USD",
    notes: "E-HEL production contract value: The company valued the deal at $464.8 million",
  });

  it("tells a rate or capacity from a contract, with money or a contract label deciding", () => {
    expect(isProductionFigure(rate)).toBe(true);
    expect(
      isProductionFigure(
        rec({
          amount: "12 aircraft per year",
          notes: "Production capacity: x",
          customer: "Serbia",
        }),
      ),
    ).toBe(true);
    expect(isProductionFigure(deal)).toBe(false);
    expect(
      isProductionFigure(rec({ amount: "100 aircraft", notes: "Order quantity: 100 aircraft" })),
    ).toBe(false);
  });

  it("is never filed as a contract", () => {
    expect(dealKind(rate)).toBe("other");
    expect(dealKind(deal)).toBe("contract");
  });
});

describe("the supplier's country", () => {
  const csg = rec({
    company: "CSG (Czechoslovak Group)",
    country: "EE",
    customer: "Estonian Ministry of Defence (tender organiser); output also intended for others",
  });

  it("reads a buyer's country from its name", () => {
    expect(buyerCountry(csg.customer)).toBe("EE");
    expect(buyerCountry("U.S. Army Combat Capabilities Development Command")).toBe("US");
    expect(buyerCountry("PT Len (Indonesian state-owned company)")).toBeUndefined();
  });

  it("is never the buyer's country unless another record of the company says it too", () => {
    expect(supplierCountry(csg, undefined, supplierWitnesses([csg]))).toMatchObject({
      basis: "buyerOnly",
    });
    const other = rec({ company: "Czechoslovak Group (CSG)", country: "CZ", customer: "US Army" });
    const w = supplierWitnesses([csg, other]);
    expect(supplierCountry(other, undefined, w)).toMatchObject({ country: "CZ", basis: "report" });
    expect(supplierCountry(csg, undefined, w)?.basis).toBe("buyerOnly");
  });

  it("is not the country of a system in the post, kept from before the company was read", () => {
    const hadrian = rec({
      company: "Hadrian",
      country: "UA",
      customer: "U.S. Navy",
      dedupeKey: "post|$900m|unknown|contract value: navy bets $900m on automated factories",
    });
    expect(supplierCountry(hadrian)?.basis).toBe("postOnly");
    expect(supplierWitnesses([hadrian]).size).toBe(0);
    expect(supplierCountry({ ...hadrian, country: "US", countryRead: true })?.country).toBe("US");
  });

  it("marks a guess that is not the buyer's as the report's", () => {
    expect(supplierCountry(rec({ country: "CZ", customer: "Estonia" }))).toEqual({
      country: "CZ",
      basis: "report",
    });
  });
});

describe("the page cells", () => {
  it("writes the amount one way and keeps the stored wording beside it", () => {
    expect(presentAmount({ amount: "$605.7 million USD", currency: "USD" })).toEqual({
      text: "$605.7 million",
      stored: "$605.7 million USD",
    });
    expect(presentAmount({ amount: "$100 million", currency: "USD" })).toEqual({
      text: "$100 million",
    });
    expect(presentAmount({ amount: "300 units per month" })).toEqual({
      text: "300 units per month",
    });
    // A weight an earlier reader took for British money is not shown as money.
    expect(presentAmount({ amount: "2,800 POUND", currency: "GBP" }).text).toBe("2,800 lb");
    expect(presentAmount({ amount: "5 млн фунтів стерлінгів", currency: "GBP" }).text).toBe(
      "£5 million",
    );
    expect(presentAmount({})).toEqual({ text: "" });
  });

  it("reads what a cut amount lost from the notes", () => {
    const notes = "Contract value: Air Force issues massive $16B contract for engine work.";
    expect(presentAmount({ amount: "$1", currency: "USD", notes }).text).toBe("$16 billion");
  });

  it("puts the buyer's name first and folds the prose after it", () => {
    const b = splitBuyer(
      "Estonian Ministry of Defence (tender organiser); output also intended for other ammunition makers in Estonia and allied countries",
    );
    expect(b.name).toBe("Estonian Ministry of Defence");
    expect(b.rest).toMatch(/^\(tender organiser\)/);
    expect(splitBuyer("x".repeat(300)).name.length).toBeLessThanOrEqual(90);
    expect(splitBuyer("U.S. Navy")).toEqual({ name: "U.S. Navy", rest: "" });
  });

  it("always names the outlet and never shows an address as text", () => {
    expect(
      procurementSource({ source: "EDR Magazine · https://www.edrmagazine.eu/a-b?x=1&#038;y=2" }),
    ).toEqual({ name: "EDR Magazine", href: "https://www.edrmagazine.eu/a-b?x=1&y=2" });
    expect(procurementSource({ source: "https://www.kyivpost.com/post/87146" })).toEqual({
      name: "kyivpost.com",
      href: "https://www.kyivpost.com/post/87146",
    });
    expect(procurementSource({ source: "Kyiv Post", sourceUrl: "https://k.example/a" })).toEqual({
      name: "Kyiv Post",
      href: "https://k.example/a",
    });
  });
});
