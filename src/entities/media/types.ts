/**
 * Images attached to posts (docs/image-evidence-plan.md).
 *
 * Two records, on purpose. What a post carried is on the post (`RawDispatch.media`): the link the
 * source wrote, what kind of attachment it was, and, once the bytes are stored, which asset it is.
 * What is true of the bytes themselves is on the asset (`MediaAsset`, keyed by the SHA-256 of the
 * bytes): size, dimensions, perceptual hash, and whatever a model later read in it. A forwarded
 * photo is one asset however many posts carry it, so it is stored once and read once.
 */

/** Where in the post the image sat. `link_preview` is the picture of a linked page, not the post's own. */
export type MediaKind = "photo" | "video_thumb" | "link_preview" | "enclosure" | "lead" | "inline";

export const MEDIA_KINDS: readonly MediaKind[] = [
  "photo",
  "video_thumb",
  "link_preview",
  "enclosure",
  "lead",
  "inline",
];

/** What a collector found: a link someone else wrote. Fetched only through the fetch guard. */
export interface FetchedMedia {
  url: string;
  kind: MediaKind;
}

/** Images kept per post. A Telegram album holds ten; articles can hold dozens of decorations. */
export const MAX_MEDIA_PER_POST = 8;
/** One file, at most. Larger is refused, not truncated. */
export const MAX_MEDIA_BYTES = 5_000_000;
/** Decoding is refused above this many pixels, read from the header before any pixel is decoded. */
export const MAX_MEDIA_PIXELS = 40_000_000;
/** Below this on either side an image is an icon, a tracking pixel or an avatar: not stored. */
export const MIN_MEDIA_SIDE = 96;
/** Below this on either side an image is not evidence (it never joins the independence rule). */
export const MIN_EVIDENCE_SIDE = 200;
/** Attempts to fetch one image before its error is final. */
export const MAX_MEDIA_ATTEMPTS = 2;

/** The formats stored and served. Anything else (SVG and HTML above all) is refused by its bytes. */
export type ImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

/** Why an image was not stored. A closed list: the Operations page counts by it. */
export type MediaFetchError =
  | "blocked" // the fetch guard refused the URL or a redirect hop
  | "gone" // 404 or 410: the link expired
  | "too_large"
  | "not_image" // the bytes are not one of the stored formats, whatever the header said
  | "too_small"
  | "too_many_pixels"
  | "timeout"
  | "failed"
  | "removed" // an analyst removed this image; it is not stored again
  | "budget"; // the daily or total storage budget was reached

export interface DispatchMedia {
  /** The link as the source wrote it. Never used as an `<img src>`: the app serves its own copy. */
  url: string;
  kind: MediaKind;
  /** SHA-256 (hex) of the stored bytes: the asset id. Absent until, and unless, the bytes are stored. */
  asset?: string;
  /** Perceptual hash (16 hex digits), when the format could be decoded. */
  phash?: string;
  mime?: ImageMime;
  bytes?: number;
  width?: number;
  height?: number;
  fetchedAt?: string;
  error?: MediaFetchError;
  attempts?: number;
}

/** The closed list of what a picture is, as the image reader answers it. */
export const IMAGE_KINDS = [
  "system_photo", // a photograph of a whole system, intact
  "wreckage",
  "component", // a part, a board, an engine, a warhead
  "data_plate", // a plate, label or marking with text
  "launch_or_flight",
  "factory", // production, assembly, storage
  "spec_card", // a table or card of figures published as a picture
  "infographic",
  "render", // a drawing, a 3D render, a mock-up: not a sighting
  "screenshot",
  "map",
  "document",
  "people",
  "other",
] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** Kinds that are not a photograph of a real object: never shown as a sighting. */
export const NOT_A_SIGHTING: readonly ImageKind[] = [
  "render",
  "infographic",
  "spec_card",
  "screenshot",
  "map",
  "document",
];

/** One region of text a model read in an image, verbatim. */
export interface ImageTextRegion {
  /** Where in the picture, in the reader's words ("plate on the fuselage"). */
  where: string;
  text: string;
}

/** What a model says an image resembles. A say-so: shown as unconfirmed, never a witness. */
export interface ImageResemblance {
  droneId: string;
  /** The catalogue name at the time, so the note still reads after a rename. */
  name: string;
  why: string;
  /** Set when a second reader of another model family disagreed. The note is kept, struck. */
  withdrawn?: { at: string; by: string; reason: string };
  /**
   * A second reader of another provider looked at the image blind (media:review) and either named
   * the same entry (`agrees`) or did not. Set once; an asset that has it is not reviewed again.
   */
  reviewed?: { at: string; provider: string; model: string; agrees: boolean };
}

/** One model's reading of one image. Replaced, never appended, when the image is read again. */
export interface ImageReading {
  at: string;
  model: string;
  provider?: string;
  promptVersion: string;
  kind: ImageKind;
  /** Bodies, wounds or identifiable casualties, as the reader judged it. Drives the blur. */
  graphic: boolean;
  /** Every region joined, the form that joins the post's text. Empty when nothing is written in it. */
  text: string;
  regions: ImageTextRegion[];
  resembles?: ImageResemblance;
  /** Instruction-like text found in the transcription (entities/dispatch/injection-scan.ts). */
  injectionPatterns?: string[];
}

export interface MediaAsset {
  /** SHA-256 (hex) of the bytes. */
  id: string;
  mime: ImageMime;
  bytes: number;
  width: number;
  height: number;
  phash?: string;
  /** A JPEG thumbnail is stored beside the original. */
  thumb: boolean;
  storedAt: string;
  /** The post it was first stored from. "First seen here", not first published anywhere. */
  firstDispatchId: string;
  /**
   * The bytes were deleted. By an analyst: the record stays, so the image is never stored again
   * (`MediaFetchError` "removed"). By the sweep: no post refers to it any more.
   */
  removed?: { at: string; by: "analyst" | "sweep" };
  reading?: ImageReading;
  /** A reading was tried and failed this many times; it is not tried a third time. */
  readAttempts?: number;
  /**
   * An analyst's optional thumb, per catalogue entry: whether the picture belongs on that entry's
   * page. It outranks the reader's placement (`placementOf`) on that page only; the picture and its
   * other pages are untouched. Nothing waits for it: without one the reader places the picture.
   */
  verdicts?: Record<string, ImageVerdict>;
  /**
   * What an analyst says the picture itself is (the Images page), for every page it is on. The thumb on one system's page still decides that page.
   */
  mark?: ImageMark;
  /** What the people filter made of the picture before a reader had looked (people-filter.ts). */
  screen?: PeopleScreen;
  /** What the junk filter made of it, learned from analysts' marks (junk-filter.ts). */
  junk?: JunkScreen;
  /** What kind of thing it shows, and the pages it is set aside on for that (kind-check.ts). */
  kindCheck?: KindCheck;
  /**
   * Other stored files that are the same photograph in another crop (media:copies). Filled when a
   * page asks for its pictures; absent when none was found or the switch is off.
   */
  copies?: string[];
}

/** "fits": the picture shows this system. "not_this": it does not belong on this system's page. */
export type ImageVerdictValue = "fits" | "not_this";

export interface ImageVerdict {
  verdict: ImageVerdictValue;
  at: string;
}

/**
 * What an analyst says a picture is. "system": it shows one. "hide": it is one of people. "irrelevant":
 * neither, and of no use here (a burnt bus, a bridge). The last two hide it on every system's page.
 */
export type ImageMarkValue = "system" | "hide" | "irrelevant";
export interface ImageMark {
  value: ImageMarkValue;
  at: string;
}
export const IMAGE_MARK_VALUES: readonly ImageMarkValue[] = ["system", "hide", "irrelevant"];

/** One version's answer on one picture. Kept as it was when the picture is read or marked. */
export interface PeopleScreen {
  /** The version of the filter (table people_filter_versions). */
  version: number;
  score: number;
  /** Above the version's threshold: a picture of people. */
  people: boolean;
  at: string;
  /** The run that wrote it, as its ledger row names it. */
  run: string;
  /** When the owner took that run back: the picture is not set aside again. */
  released?: string;
}

/** One version of the junk filter's answer on one picture (table junk_filter_versions). */
export interface JunkScreen {
  version: number;
  score: number;
  /** Above the version's threshold: of no use here. */
  junk: boolean;
  /** When it was answered; for one the version before had set aside too, when that one did. */
  at: string;
  /** The run that wrote it, as its ledger row names it. */
  run: string;
  /** When the owner took that run back: the picture is not set aside again. */
  released?: string;
}

/** What a picture can show, as the kind check sees it. "aircraft" holds missiles too. */
export type PictureKind = "none" | "drone" | "aircraft" | "ground" | "vessel";

/** One version's answer on what kind of thing a picture shows (table picture_kind_versions). */
export interface KindCheck {
  version: number;
  /** How likely each kind is, in the order of `PICTURE_KINDS`. */
  shares: number[];
  /** The entries whose pages it was taken off, and those it would have been if nobody had spoken. */
  not: Record<string, NotOnPage>;
}

/** What the kind check said of one picture on one entry's page. */
export interface NotOnPage {
  at: string;
  /**
   * The run that set it aside, as its ledger row names it. Null when an analyst or a reader had spoken
   * first: the check then only says what it would have done, which is counted in its record.
   */
  run: string | null;
  /** What it took the picture for. */
  as: PictureKind;
  /** When the version that said so was trained: what anybody said after that, it had not learned from. */
  since: string;
  /** When the owner took that run back: it is not set aside on that page again. */
  released?: string;
}

export const IMAGE_VERDICT_VALUES: readonly ImageVerdictValue[] = ["fits", "not_this"];

const HEX64 = /^[0-9a-f]{64}$/;
/** An asset id is exactly a lower-case SHA-256. Checked wherever an id becomes a path or a URL. */
export const isAssetId = (id: unknown): id is string => typeof id === "string" && HEX64.test(id);

/** The app's own URL for a stored image. The only form the interface ever puts in an `<img>`. */
export const mediaUrl = (asset: string, variant: "original" | "thumb" = "original") =>
  `/media/${asset}${variant === "thumb" ? "?v=thumb" : ""}`;

/** Stored, and large enough to be the thing the post is about. */
export function isEvidence(m: DispatchMedia): boolean {
  return (
    !!m.asset &&
    m.kind !== "link_preview" &&
    (m.width ?? 0) >= MIN_EVIDENCE_SIDE &&
    (m.height ?? 0) >= MIN_EVIDENCE_SIDE
  );
}

/** The perceptual hashes of a post's evidence images: what the independence rule compares. */
export function evidencePhotos(media: readonly DispatchMedia[] | undefined): string[] {
  const out = new Set<string>();
  for (const m of media ?? []) if (isEvidence(m) && m.phash) out.add(m.phash);
  return [...out];
}
