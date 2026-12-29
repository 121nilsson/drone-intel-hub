import { describe, expect, it } from "vitest";
import { buyerKey, buyersOf } from "@/entities/procurement/buyer-key";
import { agreedAt, dealQuantity, dealStage, deliveryYear } from "@/entities/procurement/deal-facts";
import { dealKind } from "@/entities/procurement/deal-kind";
import { deals, totals } from "@/entities/procurement/deals";
import type { Procurement } from "@/entities/procurement/types";

let n = 0;
const rec = (notes: string, over: Partial<Procurement> = {}): Procurement => ({
  id: `p${++n}`,
  company: "Acme",
  country: "US",
  customer: "US Navy",
  amount: "$2 billion",
  currency: "USD",
  notes,
  source: "Outlet",
  sourceUrl: `https://example.test/${n}`,
  announcedAt: "2026-12-01T09:30:00.000Z",
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

describe("what kind of sum a record holds", () => {
  it.each([
    ["Contract value: The Navy awarded Acme a $2 billion contract", "contract"],
    ["Contract value: The ministry set aside $2 billion in the 2027 defence budget", "budget"],
    ["Contract value: The country announced a $2 billion military aid package", "aid"],
    ["Contract value: The start-up reached a valuation of $2 billion", "valuation"],
    ["Contract value: Acme reported quarterly revenue of $2 billion", "other"],
    ["Contract value: lasers that fire for $2 billion per shot, under a new contract", "other"],
    ["Contract value: Sales rose 14% to $2 billion, driven by missile contracts", "other"],
    ["Contract value: The forces destroyed a radar worth $2 billion", "other"],
    ["Contract value: The potential contract comes to an average of $2 billion each", "other"],
    ["Contract value: The Navy ordered two destroyers worth $2 billion", "contract"],
    ["Contract value: A contract to replace destroyed Bradleys worth $2 billion", "contract"],
    ["Contract value: The contract starts at $2 billion", "contract"],
    ["Contract value: An order for interceptors that destroy drones, worth $2 billion", "contract"],
  ])("%s", (notes, kind) => {
    expect(dealKind(rec(notes))).toBe(kind);
  });

  it("holds none for a weight", () => {
    const weight = rec("Contract value: a drone carrying a 2,800 p", { amount: "2,800 POUND" });
    expect(dealKind(weight)).toBe("other");
    expect(deals([weight])).toEqual([]);
  });

  it("says nothing where the quote does not, and never calls that a contract", () => {
    expect(dealKind(rec("Contract value: The figure is $2 billion"))).toBe("unstated");
    expect(dealKind(rec(""))).toBe("unstated");
  });
});

describe("what a quote says beside the amount", () => {
  it("counts pieces and not years, money or orders", () => {
    expect(
      dealQuantity(rec("Contract value: Navy orders 15 more KC-46A tankers in $2 billion deal")),
    ).toBe(15);
    expect(
      dealQuantity(rec("Contract value: a $2 billion contract over 10 years with 23 countries")),
    ).toBeUndefined();
  });

  it("reads a delivery year only where delivery is said", () => {
    expect(
      deliveryYear(rec("Contract value: a $2 billion contract, with deliveries by 2029")),
    ).toBe(2029);
    expect(
      deliveryYear(rec("Contract value: a $2 billion contract signed in 2024")),
    ).toBeUndefined();
  });

  it("tells a contract of 2018 from the report of it", () => {
    expect(agreedAt(rec("Contract value: In March 2018 Acme signed a $2 billion contract"))).toBe(
      "2018-03",
    );
    expect(agreedAt(rec("Contract value: Acme signed a $2 billion contract"))).toBeUndefined();
  });

  it("tells a possible sale from a signed one", () => {
    expect(dealStage(rec("Contract value: approved a possible $2 billion sale"))).toBe("open");
    expect(dealStage(rec("Contract value: Acme signed a $2 billion contract"))).toBe("signed");
    expect(dealStage(rec("Contract value: the $2 billion contract"))).toBeUndefined();
  });
});

describe("one buyer in two spellings", () => {
  it.each([
    ["U.S. Navy", "US Navy"],
    ["Ministry of Defence of Ukraine", "Ukraine Ministry of Defense"],
    ["Polish Ministry of National Defense", "Poland's Ministry of National Defence"],
    ["Türkiye", "Turkey"],
  ])("%s is %s", (a, b) => {
    expect(buyerKey(a)).toBe(buyerKey(b));
  });

  it("keeps different buyers apart", () => {
    expect(buyerKey("U.S. Navy")).not.toBe(buyerKey("U.S. Army"));
    expect(buyerKey("U.S. Navy")).not.toBe(buyerKey("Royal Canadian Navy"));
    expect(buyerKey("Ukraine")).not.toBe(buyerKey("Armed Forces of Ukraine"));
  });

  it("splits a list of buyers and names none for an unknown one", () => {
    expect(buyersOf("U.S. Department of War / U.S. Army")).toHaveLength(2);
    expect(buyersOf("Germany, Netherlands and Sweden").map((b) => b.key)).toEqual([
      "DE:",
      "NL:",
      "SE:",
    ]);
    expect(buyersOf("Unknown")).toEqual([]);
    expect(buyersOf(undefined)).toEqual([]);
  });
});

describe("one row per deal", () => {
  const signed = "Contract value: Acme signed a $2 billion contract";

  it("joins the same deal told by two outlets, and counts them", () => {
    const all = deals([
      rec(signed, { source: "One" }),
      rec(signed, { source: "Two", customer: "" }),
    ]);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ outlets: 2, incomplete: false });
  });

  it("does not join two deals of one supplier for the same sum and different systems", () => {
    expect(
      deals([
        rec(signed, { systemNames: ["AH-64E"], customer: "" }),
        rec(signed, { systemNames: ["P-8A"], customer: "" }),
      ]),
    ).toHaveLength(2);
  });

  it("does not join two suppliers", () => {
    expect(deals([rec(signed), rec(signed, { company: "Globex" })])).toHaveLength(2);
  });

  it("joins a partner's record that names the prime contractor", () => {
    const partner = rec(signed, {
      company: "Globex",
      customer: "Finnish Defence Forces (Acme as prime contractor)",
    });
    expect(deals([rec(signed), partner])).toHaveLength(1);
  });

  it("leaves a contract out of the sum when no report says it is signed", () => {
    const plan = rec("Contract value: Brazil to buy 16 more Gripens in $2 billion contract");
    expect(deals([plan])[0]).toMatchObject({ kind: "contract", stage: undefined });
    expect(totals(deals([plan]))).toEqual([]);
  });

  it("does not date a deal by the output it is to raise", () => {
    const raise =
      "a $2 billion award will lift output from roughly 600 interceptors in 2025 to 2,000";
    expect(agreedAt(rec(`Contract value: ${raise}`))).toBeUndefined();
  });

  it("calls a contract without a supplier or a buyer incomplete, a supplier as buyer too", () => {
    expect(deals([rec(signed, { customer: "" })])[0]!.incomplete).toBe(true);
    expect(deals([rec(signed, { company: "Unknown" })])[0]!.incomplete).toBe(true);
    expect(deals([rec(signed, { customer: "Acme" })])[0]!.incomplete).toBe(true);
  });

  it("sums complete signed contracts, each currency for itself", () => {
    const all = deals([
      rec(signed),
      rec("Contract value: signed a $1 billion contract", { amount: "$1 billion", company: "B" }),
      rec("Contract value: signed a €3 billion contract", {
        amount: "€3 billion",
        currency: "EUR",
        company: "C",
      }),
      rec(signed, { company: "Unknown", customer: "Peru" }),
      rec("Contract value: a possible $2 billion sale contract", { company: "E" }),
      rec("Contract value: a $2 billion defence budget", { company: "F" }),
    ]);
    expect(totals(all)).toEqual([
      { currency: "USD", amount: 3e9, deals: 2, largest: 2e9 },
      { currency: "EUR", amount: 3e9, deals: 1, largest: 3e9 },
    ]);
  });
});
