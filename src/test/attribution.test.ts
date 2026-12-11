import { describe, expect, it } from "vitest";
import {
  attributedOrigins,
  buildOriginResolver,
  originKeyOfName,
} from "@/entities/dispatch/attribution";

const rybar = originKeyOfName("Rybar");

describe("attributedOrigins", () => {
  it("reads an English cue and the name after it", () => {
    expect(attributedOrigins("Strikes continue, according to Rybar.", "Reuters")).toEqual([rybar]);
    expect(attributedOrigins("As reported by Rybar, the drone was hit", "Reuters")).toEqual([
      rybar,
    ]);
  });

  it("reads Russian and Ukrainian cues with case endings", () => {
    expect(attributedOrigins("По данным Рыбаря, цель поражена", "Reuters")).toEqual([rybar]);
    expect(attributedOrigins("Як пише Рибар, ціль уражена", "Reuters")).toEqual([rybar]);
    expect(attributedOrigins("за даними «Рибаря» ціль уражена", "Reuters")).toEqual([rybar]);
    expect(attributedOrigins("со ссылкой на Рыбарь сообщается", "Reuters")).toEqual([rybar]);
  });

  it("reads Swedish cues and quoted names", () => {
    expect(attributedOrigins('Enligt "Rybar" träffades målet', "Reuters")).toEqual([rybar]);
    expect(attributedOrigins("Uppger Rybar att målet träffades", "Reuters")).toEqual([rybar]);
  });

  it("does not take a generic source for an origin", () => {
    expect(attributedOrigins("According to sources, a drone was hit", "X")).toEqual([]);
    expect(attributedOrigins("According to Ukrainian officials, a drone was hit", "X")).toEqual([]);
    expect(attributedOrigins("По данным источников, дрон сбит", "X")).toEqual([]);
    expect(attributedOrigins("За даними джерел, дрон збито", "X")).toEqual([]);
    expect(attributedOrigins("According to the Ministry of Defense, a drone", "X")).toEqual([]);
    expect(attributedOrigins("Video via Telegram shows a drone", "X")).toEqual([]);
  });

  it("never attributes a post to its own outlet", () => {
    expect(attributedOrigins("According to Rybar, a drone was hit", "Rybar")).toEqual([]);
    expect(attributedOrigins("По данным Рыбаря", "Rybar · https://t.me/rybar/1")).toEqual([]);
  });

  it("reads links: t.me handles and hosts, through the monitored source when there is one", () => {
    const resolver = buildOriginResolver([
      { name: "Two Majors", platform: "Telegram", handle: "@dva_majors" },
      { name: "The War Zone", platform: "Web", handle: "https://www.twz.com/feed" },
    ]);
    const key = (n: string) => originKeyOfName(n);
    expect(attributedOrigins("see https://t.me/dva_majors/123", "X", resolver)).toEqual([
      key("Two Majors"),
    ]);
    expect(attributedOrigins("see https://www.twz.com/news/x", "X", resolver)).toEqual([
      key("The War Zone"),
    ]);
    // Unmonitored hosts still share a key, so two posts citing one site share an origin.
    expect(attributedOrigins("see https://www.reuters.com/a", "A")).toEqual(
      attributedOrigins("details: https://reuters.com/b", "B"),
    );
  });

  it("two posts citing one unmonitored outlet share a key, a different outlet does not", () => {
    const a = attributedOrigins("According to Reuters, x", "A");
    expect(a).toEqual(attributedOrigins("Citing Reuters, y", "B"));
    expect(a).not.toEqual(attributedOrigins("Citing Bellingcat, y", "B"));
  });

  it("caps origins at three", () => {
    const text = "According to Alpha, citing Bravo, via Charlie, as reported by Delta.";
    expect(attributedOrigins(text, "X")).toHaveLength(3);
  });

  it("finds no origin in a plain post", () => {
    expect(attributedOrigins("A Lancet drone hit the target near Kupiansk.", "X")).toEqual([]);
    expect(attributedOrigins("", "X")).toEqual([]);
  });
});
