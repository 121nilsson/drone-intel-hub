import type { ReportedEventKind } from "@/entities/drone/types";

/**
 * An incident is one thing that happened at a place and a time: a strike, a shootdown, a sighting
 * or a capture. It has zero or more catalogued systems, unlike a reported event, which belongs to
 * one. Incidents are computed from the reports each time they are read and never stored, so a
 * merge, a re-analysis or a withdrawal of what they rest on needs no repair here.
 */

/** The event kinds that belong on a situation map. A test, a delivery or a fair does not. */
export const INCIDENT_KINDS = ["strike", "shootdown", "sighting", "capture"] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];
export const isIncidentKind = (k: ReportedEventKind | string): k is IncidentKind =>
  (INCIDENT_KINDS as readonly string[]).includes(k);

/** What was used, as the report says it. */
export const INCIDENT_WEAPONS = ["drone", "missile", "artillery", "other", "not_stated"] as const;
export type IncidentWeapon = (typeof INCIDENT_WEAPONS)[number];

/**
 * How exact a place is, finest first. "near" is a wording such as "near Kherson" or "the Lyman
 * sector": the town is known, the spot is not. A region or a district is an area, never a point.
 */
export const PLACE_PRECISIONS = ["facility", "town", "near", "district", "region"] as const;
export type PlacePrecision = (typeof PLACE_PRECISIONS)[number];

export interface IncidentPlace {
  /** The gazetteer's id, so "Kyiv" and "Київ" are one place. */
  id: string;
  name: string;
  /** ISO country, by the gazetteer; "" for open water. */
  country: string;
  /** Region code within the country ("UA.11"), when known. */
  region?: string;
  regionName?: string;
  lat: number;
  lon: number;
  precision: PlacePrecision;
  /** Half the width of an area that no region outline exists for (a sea). */
  radiusKm?: number;
}

/** Why a report is in the list and not on the map. */
export const UNPLACED_REASONS = [
  "no_place",
  "country_only",
  "several_places",
  "launch_site",
  "ambiguous",
  "unknown",
] as const;
export type UnplacedReason = (typeof UNPLACED_REASONS)[number];

export type PlaceResult =
  { place: IncidentPlace; unplaced?: undefined } | { place?: undefined; unplaced: UnplacedReason };

/** One post's word on one incident. */
export interface IncidentReport {
  /** RawDispatch.id. */
  postId?: string;
  /** The outlet and link as stored on the claim ("Outlet · https://…"). */
  source: string;
  quote: string;
  /** ISO day the post was published, or read when it carries no date. */
  reportedOn: string;
  /** Who read it: the main extraction (with a named system) or the incident reader. */
  readBy: "extraction" | "incident_reader";
}

/** What the reports say was done to a system: it was what was hit, or what was shot down. */
export type SystemRole = "hit" | "shot_down";

export interface IncidentSystem {
  id: string;
  name: string;
  /** Only where a report's sentence says so; most say nothing either way. */
  role?: SystemRole;
}

/**
 * One incident as the incident reader (AI) found it in a post: every field but `kind`, `weapon` and
 * `country` is the post's own words, checked against the post before it is stored.
 */
export interface ReadIncident {
  kind: IncidentKind;
  weapon: IncidentWeapon;
  place?: string;
  /** Where it was launched from, when the post says so. Never drawn as where it hit. */
  launchPlace?: string;
  country?: string;
  dateLabel?: string;
  quote: string;
}

/** A report before it is placed and joined with the others. */
export interface IncidentDraft {
  kind: IncidentKind;
  weapons: IncidentWeapon[];
  /** The place as the report wrote it. */
  placeText?: string;
  country?: string;
  /** Resolved date: an ISO day, a month or a year. */
  date?: string;
  dateLabel?: string;
  /** The report names where it was launched and not where it hit. */
  launchOnly?: boolean;
  systems: IncidentSystem[];
  /** Those of its systems that are one system and not a family: a Buk-M3, not a "Shahed". */
  single?: string[];
  reports: IncidentReport[];
}

export interface Incident {
  /** Stable while its first report stands. */
  id: string;
  kind: IncidentKind;
  /** Every weapon a report states; ["not_stated"] when none does. */
  weapons: IncidentWeapon[];
  placeText?: string;
  country?: string;
  place?: IncidentPlace;
  unplaced?: UnplacedReason;
  /** ISO day, month or year as far as a report states it. */
  date?: string;
  dateLabel?: string;
  /** The first day it was reported; what an incident without a date is shown and sorted by. */
  reportedOn: string;
  systems: IncidentSystem[];
  reports: IncidentReport[];
  /** Different outlets, not independent origins: three can quote one general staff. */
  outlets: number;
  /**
   * It has a place, and the incident reader has read every post behind it in full without filing
   * anything on the sentences it rests on. Not said of one without a place: the reader is told not
   * to list those, so its silence says nothing about them.
   */
  readerFoundNone?: true;
}
