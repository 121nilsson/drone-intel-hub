/**
 * The on/off switches of the autonomous loops, one definition each. Every loop asks
 * `autonomySwitchEnabled(name)` rather than reading its environment variable itself, so the
 * reading rule is the same everywhere: a switch is on unless its variable is "off", ignoring case
 * and surrounding spaces. An unset or empty variable keeps the default, which is on.
 *
 * Why one rule: the three loops used to read their variables differently (one case-sensitive,
 * one not), so the same "off" could disable one loop and silently leave another running.
 *
 * Names are the keys the scheduled-task list refers to (`ScheduledTask.switch`), so the job
 * table and the code cannot drift apart without a test failing.
 */
export const AUTONOMY_SWITCHES = {
  analytics_history: {
    env: "ANALYTICS_HISTORY",
    default: true,
    description: "Record hourly analytics observations for 400 days. Off stops sampling.",
  },
  radar_scan: {
    env: "RADAR_SCAN",
    default: true,
    description:
      "Lets the radar record each night what was reported (one row per judged post and one per system it is tied to, never changed afterwards) and count the week the Radar page shows. It changes no catalogue data. Off records nothing and the page keeps the last night, saying how old it is; when it is turned on again, the posts judged meanwhile are recorded as they stand then.",
  },
  radar_steering: {
    env: "RADAR_STEERING",
    default: true,
    description:
      "Lets the week's reporting order two queues. The gap search takes, among systems never searched for or last searched for on the same day and of the same class, the one that most separate outlets named in the radar's week first. The second reader takes the confirmed values it reads last in turn: one of the newest, then the newest of those whose sources disagree or that the radar lists as changed. What the radar says is taken from its newest night, while that is at most two days old. It changes no limit, no gate and no verdict, and nothing moves ahead of a higher class. Off gives both queues the order they had without it.",
  },
  rules_autopromote: {
    env: "RULES_AUTOPROMOTE",
    default: true,
    description:
      "Lets a sandboxed rule that meets the promotion bar become active without an analyst. Off keeps every rule in shadow.",
  },
  autocorrect: {
    env: "AUTOCORRECT",
    default: true,
    description:
      "Lets the corrector apply its findings: a unit slip that two or more independent outlets expose, and a figure the physical bounds expose. A kind analysts distrust is never applied. Every apply and withdrawal is written to the ledger. Off keeps every finding a proposal, and takes back the ones already applied on the next sync.",
  },
  rule_probation: {
    env: "RULE_PROBATION",
    default: true,
    description:
      "Returns a quarantined generated rule to shadow after seven days, so it can earn promotion again. Off leaves every quarantine in place until an analyst acts.",
  },
  rule_replay: {
    env: "RULE_REPLAY",
    default: true,
    description:
      "Hands the posts a quarantined rule shaped back to the pipeline, to be read again without it. Off leaves those posts' claims in place until an analyst or a later re-analysis changes them.",
  },
  source_probe: {
    env: "SOURCE_PROBE",
    default: true,
    description:
      "Fetches a system-disabled source once a week, and turns it back on when it returns posts. Off leaves every system-disabled source off until an analyst re-enables it.",
  },
  source_discovery: {
    env: "SOURCE_DISCOVERY",
    default: true,
    description:
      "Lets the system add a source it found cited: a Telegram channel or outlet that at least two independent monitored outlets cite or link to in three relevant posts, once a real fetch parses at least five posts, at least 30 % of them on topic and one naming a system in the catalogue. An added source is on probation for 21 days and is turned off again when it yields no relevant posts. Every addition and withdrawal is written to the ledger. A source an analyst removed or switched off is never added again. Off finds and changes nothing.",
  },
  identity_autoapply: {
    env: "IDENTITY_AUTOAPPLY",
    default: true,
    description:
      "Lets the identity loop approve a candidate alias that two independent sources tie to the system and none to another, and a variant relation that two independent sources state and none contradicts, and take either back when the archive stops saying so. It also returns a stored alias nobody decided on to candidate when the name is another entry's own or only describes a family, the merge gate holds the two entries apart, and fewer than two independent sources say the two are one system, and reads the posts filed through it again, and returns a stored variant link that the catalogue's own links or numbers contradict, or that neither a name, a maker nor two sources naming the two together support. Every apply and withdrawal is written to the ledger. Off leaves every alias candidate for an analyst.",
  },
  identity_merge: {
    env: "IDENTITY_MERGE",
    default: true,
    description:
      "Lets the identity loop merge two entries that the reports or the catalogue show to be one system (a shared Wikidata item, two independent sources stating the names equivalent, or a verified alias), as a redirect that an analyst or the loop's own recheck can undo. Hard blocks (a relation, a different-systems mark, a differing number, an analyst's rejection) always refuse. Every merge and withdrawal is written to the ledger. Off leaves every merge to an analyst.",
  },
  identity_split: {
    env: "IDENTITY_SPLIT",
    default: true,
    description:
      "Lets the identity loop split a name form off an entry when two independent sources state it is a variant of that entry and none contradict it, and figures were filed under the entry through that name: the name becomes its own entry, a variant of the parent, and its posts are re-read so their figures file there. A withdrawal redirects the new entry back into the parent and returns the name; an analyst merging it back rejects that split for good. Every split and withdrawal is written to the ledger. Off leaves every split to an analyst.",
  },
  identity_family: {
    env: "IDENTITY_FAMILY",
    default: true,
    description:
      "Lets the identity loop class an entry a family (an umbrella over its variants) when two or more entries are its verified variants, it has few well-sourced figures of its own, its name carries no numbered designation, and two independent sources use the name generically. Rechecked daily and withdrawn when that stops holding. An analyst who sets or clears the class owns it. Every class and withdrawal is written to the ledger. Off leaves every class to an analyst.",
  },
  identity_retire: {
    env: "IDENTITY_RETIRE",
    default: true,
    description:
      'Lets the identity loop retire a catalogue entry whose name today\'s rules say is not a system (an organisation, unit or outlet name, a bare class phrase such as "Droni", or a name that stands for several systems the catalogue has, such as "Shahed-type drones" or "Geran-4/5"), when no analyst has touched it, it is no seed or reference entry, no merge or variant link involves it (other than to what such a name stands for), and no analyst restored it before. A retired entry is left out of every reader\'s catalogue but keeps every claim, and the name is kept out of the Queue so the next report does not promote a twin. Rechecked daily: an entry whose name no longer fails or that gained a protection is restored. An analyst can restore any entry and it is never retired again. At most one a run at first, growing with the retirements that survived. Every retirement and restore is written to the ledger. Off retires nothing and restores nothing.',
  },
  identity_scope: {
    env: "IDENTITY_SCOPE",
    default: true,
    description:
      'Lets the identity loop set an entry\'s scope (unmanned, counter-UAS or other) when two independent sources describe it with a word bound to its name ("Shahed-136 drone", "Patriot air defense system", "Iskander-M ballistic missile") and its rival scopes have at most a quarter as many sources; nothing is set when the reports do not settle it. Rechecked weekly and withdrawn when that stops holding. An analyst who sets or clears the scope owns it. Every class and withdrawal is written to the ledger. Off leaves every scope to an analyst.',
  },
  identity_flight_profile: {
    env: "IDENTITY_FLIGHT_PROFILE",
    default: true,
    description:
      "Lets the identity loop set the ballistic flight profile on an entry scoped as \"other\" when two independent sources call it a ballistic missile with the words bound to its name and none calls it another kind of missile or unmanned. A family or an entry with variants gets none. The profile swaps the plausible bounds of speed, altitude, range and weight for a ballistic missile's (higher ceilings, and floors a subsonic figure fails); setting it and taking it back both redo the bounds check of the entry's figures. Rechecked weekly and withdrawn when that stops holding. An analyst who sets or clears the profile owns it. Every profile and withdrawal is written to the ledger. Off leaves the flight profile to an analyst.",
  },
  maker_quotes: {
    env: "MAKER_QUOTES",
    default: true,
    description:
      'Lets the system find, for a link that says who makes a system and has no quote, a sentence in a stored post that says so in one of a few closed wordings ("Raytheon\'s SPY-6", "CB90 made by Saab"), and put it on the link. The link and every figure stay as they are, and no model is asked. A quote is taken back when the names, the rule or the post no longer bear it out, or by the owner on the Ledger. Every addition and withdrawal is written to the ledger. Off finds nothing and checks nothing; the quotes already found stay.',
  },
  identity_jury: {
    env: "IDENTITY_JURY",
    default: true,
    description:
      "Lets the daily AI brake read a sample of applied identity decisions (merges, splits, aliases, variant relations) with two readers from different model families, blind, alongside hard controls whose answer is known. A decision is withdrawn through its loop's own withdrawal only when both readers have earned a vote on the controls and both say it was wrong, each quoting the reports. It never lets a loop act. Off reads nothing and withdraws nothing.",
  },
  identity_duplicate_jury: {
    env: "IDENTITY_DUPLICATE_JURY",
    default: true,
    description:
      'Lets two readers from different model families resolve possible-duplicate pairs the deterministic gate cannot decide, blind and each quoting the reports, once both have earned a vote on the hard controls. Both saying "same" merges the pair through the merge gate (every hard block still refuses; at most one such merge a run, under the merge loop\'s earned-trust cap). Both saying "different" marks the pair as two systems on both entries. Anything else changes nothing. Both are reversible and written to the ledger; an analyst\'s decision is never overwritten. Off reads nothing and changes nothing.',
  },
  identity_invariants: {
    env: "IDENTITY_INVARIANTS",
    default: true,
    description:
      "Lets the nightly catalogue check take back an autonomous identity decision (an alias, a variant relation, a merge, an origin fill or a spec-key mapping) that breaks an invariant or belongs to a category whose reversal rate has paused it, through that loop's own withdrawal. It never touches an analyst's decision. Every withdrawal is written to the ledger. Off leaves violations unreported and every decision in place.",
  },
  identity_review: {
    env: "IDENTITY_REVIEW",
    default: true,
    description:
      "Lets a model read one system through its reports every few minutes and propose aliases and relations, each with a verbatim quote. It decides nothing: an alias still needs the evidence gate. Off stops the reading and its token spend.",
  },
  spec_key_healing: {
    env: "SPEC_KEY_HEALING",
    default: true,
    description:
      "Lets the identity loop map a spec key the rules do not know onto the measurement it is a spelling variant of, when its claims agree with that measurement's unit, and take the mapping back when they stop. Every mapping and withdrawal is written to the ledger. Off leaves every such key on its own.",
  },
  spec_key_review: {
    env: "SPEC_KEY_REVIEW",
    default: true,
    description:
      "Lets a model read a batch of spec keys nothing maps yet and say which measurement each is. The answer is applied only when the data bears it out (the claims carry the measurement's unit and the key or the quotes name it), at most five a run, and is taken back when the data stops saying so. Every mapping is written to the ledger. Off stops the reading and its token spend.",
  },
  media_collection: {
    env: "MEDIA_COLLECTION",
    default: true,
    description:
      "Lets the sync store the pictures posts carry: each image is fetched through the fetch guard, checked by its bytes, kept once under the SHA-256 of the bytes and shown from the app's own copy, and a media-led repost of a stored photo becomes a duplicate. A daily sweep deletes the bytes of pictures no post refers to. An analyst can remove an image for good and it is never stored again. Off fetches and deletes nothing; links stay on the posts.",
  },
  image_reading: {
    env: "IMAGE_READING",
    default: true,
    description:
      "Lets an hourly job have a vision model read the stored pictures of posts, at most twenty a run and within a daily output ceiling. The reading (what the picture is, the text written in it, which catalogue entry it resembles) is kept on the picture and shown as unconfirmed. The text is copied to the posts that carry the picture, apart from the post's own text, unless it holds instruction-like text; a post whose text could now carry a figure goes back for analysis once. The model sees the picture and a list of names, never the post. Removing an image takes its text off the posts. Off reads nothing and spends no tokens; with no <PROVIDER>_VISION_MODEL set nothing is read either, and the task says so.",
  },
  brief_refresh: {
    env: "BRIEF_REFRESH",
    default: true,
    description:
      "Lets an hourly job write the dossier brief of an entry whose brief is missing or whose facts changed, instead of the browser generating it when someone opens the page. A brief is derived text and no ledger event is written; the task run is its record. Age alone never rewrites a brief. Off spends nothing by itself: no job and no page writes a brief, and the dossier shows the stored one until someone presses its button.",
  },
  briefing_summary: {
    env: "BRIEFING_SUMMARY",
    default: true,
    description:
      "Lets a daily job at 04:00 UTC write the executive summary of the front page. It is derived text and no ledger event is written; the task run is its record. Off writes none by itself: the page shows the last one with its time until someone presses Regenerate.",
  },
  ai_verifier: {
    env: "AI_VERIFIER",
    default: true,
    description:
      "Runs the second reader that checks the claims the deterministic checks left uncertain. Off stops new readings; votes already earned stay under AI_VERIFIER_VOTE.",
  },
  ai_verifier_vote: {
    env: "AI_VERIFIER_VOTE",
    default: true,
    description:
      'Lets the second reader act on claims the deterministic checks left uncertain, per attribute family and language, where its injected controls earn it: a "supported" confirms the claim where altered-figure controls keep false supports within 5 % and wrong-system controls do not show more than that (not one whose value is no property of the system, and not yet one whose sentence names another system and not this one), and a "contradicted" that quotes the post takes the claim out of the count (it stays shown) where true controls keep false objections within 5 %. Re-stamped every verification:ai run, so a stratum that drifts over budget loses its votes. Off takes every vote and objection back on the next run. Every vote that changes a claim\'s grade is written to the ledger.',
  },
  reader_hold: {
    env: "READER_HOLD",
    default: true,
    description:
      'Lets the second reader hold a value the deterministic checks verified. When a reader independent of the extractor says "contradicted" and quotes the post, the value is shown as unconfirmed; it is never taken out, and it still counts while nothing else in the attribute is confirmed. Only a model family whose false objections on known answers (the git corpus and Wikidata\'s) are at most 5 % with 95 % confidence may hold. At most 10 new holds a run, fewer until earlier ones have stood. A hold is released when its reading or the verdict changes, when the family proves over budget, or by the owner on the Ledger page. Off releases every hold on the next run, and the reader no longer reads verified values. Those releases count as holds taken back, so after more than a few the loop holds nothing for a week once it is on again.',
  },
  figure_kind: {
    env: "FIGURE_KIND",
    default: true,
    description:
      'Lets a reader say what a confirmed headline figure is said of. The other checks ask whether the report states the figure; it does for "hit a target more than 80 km away", and that is not the system\'s range. A model of another family than every one that extracted the figure reads the part of the report around it and answers: what the system can do, one occasion, or a plan or requirement. The last two, with a passage from the report, are held as unconfirmed: shown, and counted while nothing else in the attribute is confirmed. It confirms nothing. A model family may hold only while it takes at most 5 % of known properties for something else, with 95 % confidence, on figures read apart from the catalogue. At most 20 new holds a run, fewer until earlier ones have stood. A hold is released when the figure is read again and is a property, when the record of its family does not keep to the budget, or by the owner on the Ledger page. Off reads nothing and releases every hold on the next run, which counts as holds taken back: after more than a few, the loop holds nothing for a week once it is on again.',
  },
  ai_challenger: {
    env: "AI_CHALLENGER",
    default: true,
    description:
      "Lets a challenger settle the second reader's contradictions that its own controls do not back. When the reader contradicts a claim the checks left uncertain, quoting the post, but holds no objection in that stratum, a model of another family than the reader and every extractor reads the same question blind. Only when it contradicts the claim too, quoting the post, and its own true controls in the stratum keep false objections within 5 %, is the claim taken out of the count (it stays shown). It never confirms a claim. Re-stamped every verification:ai run; at most 15 posts and 10 of its own controls an hour, under the readers' daily output ceiling. Every objection it backs is written to the ledger. Off reads nothing, and the objections it backed are taken back on the next run; turning the second reader's vote (AI_VERIFIER_VOTE) off takes them back too.",
  },
  image_review: {
    env: "IMAGE_REVIEW",
    default: true,
    description:
      'Lets a second vision model from another provider look at a stored picture blind (without the first reader\'s answer or the post) and say which catalogue entry it resembles. If it names the same entry the note is marked "second reader agrees"; if it names another entry or none, the note "resembles X" is struck and kept with the reason. At most ten pictures a run, within the image output ceiling. A resemblance is only ever a displayed say-so: no gate, consensus rule or identity loop reads it, so nothing in the catalogue changes. Needs a vision model for two providers. Every withdrawal is written to the ledger. Off reads nothing and spends nothing.',
  },
  image_copies: {
    env: "IMAGE_COPIES",
    default: true,
    description:
      "Lets an hourly job compare the stored pictures that meet on one system's page by their content, so two crops of one photograph are one tile there. No model is asked and nothing is deleted, merged or taken off a post: only how a system's page groups its pictures changes, and the other versions stay reachable from the picture. Pictures a model has read as cards, tables, maps or screenshots are left to the hash. Each run that finds a copy writes one ledger event, with an undo that keeps those pictures apart for good. Off compares nothing, and every page shows the crops as pictures of their own again at once.",
  },
  people_filter: {
    env: "PEOPLE_FILTER",
    default: true,
    description:
      "Lets a small image model on this machine set aside stored pictures of people (a minister, a press conference) before a reader has looked at them. A set-aside picture is listed apart on the systems' pages, is no system's card picture and is read last; it is never deleted, and the reader's answer or an analyst's mark outranks the filter at once. One in five is read at its ordinary place, and a version is stopped when those answers prove more than one in ten wrong. Every night a new version is trained when enough new answers have come in, and it acts only when it does at least as well, or finds three more for each mistake more (up to one in a hundred), on pictures no version has learned from. Works on at most a quarter of one processor core (PEOPLE_FILTER_CPU_PERCENT), the image model at the lowest priority. Every run that sets a picture aside and every new version is one ledger event with an undo. Off runs nothing, and everything it set aside is back at once.",
  },
  image_reader_vote: {
    env: "IMAGE_READER_VOTE",
    default: true,
    description:
      "Lets the image reader confirm a figure that only a picture of the post carries, per script (Latin, Cyrillic), where the vision model has earned it on drawn control cards: at least 20 decided and the upper bound of its error rate within 5 %. Without a vote such a figure is shown as unconfirmed and never adds to a confirmed value; the second reader never confirms it. Re-stamped every verification:ai run, so a model change or a standing lost takes the vote back. Off takes every vote back on the next run. Every vote is written to the ledger.",
  },
  relevance_recovery: {
    env: "RELEVANCE_RECOVERY",
    default: true,
    description:
      "Lets the system check the relevance gate against itself: each run a model reads a few posts the gate dropped (spread across sources, at most 20) and, when one names a specific system verbatim, the post goes back to the queue for the ordinary pipeline, whose own verdict stands. It also measures how often the gate misses, with injected controls, and learns a literal hint term when at least three true misses from two outlets share a word and under 2 % of the dropped posts carry it; a term whose admitted posts rarely produce a system is withdrawn and never learned again. Every recovery, learned term and withdrawal is written to the ledger. Off samples nothing, requeues nothing, learns nothing, and the gate stops reading learned terms.",
  },
  model_route: {
    env: "MODEL_ROUTE",
    default: true,
    description:
      "Lets the system choose which configured provider and model extraction tries first, from what each verifies: a challenger replaces the tier's first pair when both have at least 200 verdict-carrying claims in 30 days, its verified-rate lower bound is within a point of the incumbent's rate, and it costs at least 15 % less per verified claim (or the same and clearly better). It only reorders the operator's configured chain. 5 % of extraction calls (never the second reader, the jury, controls or translation) try the next candidate first so a fallback earns evidence. A route is withdrawn daily when its pair leaves the chain or its rate drops more than 3 points, and by the known-answer probes when the same posts read worse since it was applied (PROBE_BRAKE); a tier changes at most once a day and rests 7 days after a withdrawal. Every route and withdrawal is written to the ledger. Off reads no stored route, explores nothing and proposes nothing: the configured order applies.",
  },
  extraction_hints: {
    env: "EXTRACTION_HINTS",
    default: true,
    description:
      "Lets extraction learn from the system's own checks. A hint is one sentence from a closed set in code, placed beside the versioned prompt, for one fault: a figure whose unit the text does not carry (per attribute family) or a quote that is not in the post. On trial, half of a language's posts get it and every post is stamped with its arm; it is applied when its half shows the fault less (Fisher's exact test, one-sided, judged when the arms reach 100, 200, 400 and 800 posts with 1 % split over the four looks) without losing more than a tenth of the verified figures per post. Applied, it goes to nine posts in ten; the tenth held out, and the known-answer probes in its language, take it back. Every trial, application, withdrawal and trial that ended without a verdict is written to the ledger. Off: no hint is sent, no post is stamped and the daily job does nothing; the prompt is as it was written.",
  },
  probe_brake: {
    env: "PROBE_BRAKE",
    default: true,
    description:
      "Lets the known-answer probes act as a brake, on posts whose answer is in git and never on the audit seed set. A model route is withdrawn when the posts probed both before and after it was applied read worse (a one-sided sign test at 1 % over at least 20 posts, a post and its variants counting once), and that pair is not chosen again until the pipeline version changes. After a new pipeline version the sync's re-read of the archive waits for the probes, at most 36 hours, and is held while the same posts read worse than under the version the archive is in, at most 7 days, then it runs anyway; new posts are never held. While either comparison is waited for, a probe run reads the posts it needs first. Every withdrawal, hold and release is written to the ledger. Off: the probes only measure, and the re-read starts at once.",
  },
  verifier_path_brake: {
    env: "VERIFIER_PATH_BRAKE",
    default: true,
    description:
      "Lets the loop hold a way the identity check passes claims when constructed errors pass it too often on real posts. Held claims turn unconfirmed and go to the second reader until a later verifier version measures within budget or the owner releases the path. Off: nothing is measured, held or released, and every marker comes off at the next hourly run.",
  },
  verdict_rejudge: {
    env: "VERDICT_REJUDGE",
    default: true,
    description:
      "Lets the deterministic checks judge every stored figure again each night, against the names the catalogue has then. A figure whose post names a system that was added after the figure turns unconfirmed, and one held because of a name that is gone passes again. The figures that changed are written to the ledger. Off: a figure keeps the verdict it got when it was read, until the verifier itself changes.",
  },
  external_answers: {
    env: "EXTERNAL_ANSWERS",
    default: true,
    description:
      "Lets the system add known answers from Wikidata: where an item that is a drone or counter-drone class shares a name with exactly one catalogue entry (and, when both name a maker, the same maker) and states a single figure that a catalogue claim also gives, the post that claim quotes becomes a known answer with Wikidata's value and the shared name, at most three posts per item and a per-run cap that grows with answers that stand. The known-answer probes then grade the chain on it. An answer is withdrawn when Wikidata stops stating that figure or the item stops matching; the owner can take one back on the Ledger, and that item and post are not paired again. Every addition and withdrawal is written to the ledger. Off: nothing is fetched or added, and the probes leave the external answers out.",
  },
  degraded_reread: {
    env: "DEGRADED_REREAD",
    default: true,
    description:
      "Lets the sync read a post again when a model it was owed did not answer and the heuristic or the shallow result was kept instead. Such a post is marked when it is filed and handed back to the queue once the queue is clear: at most 25 a run, after 1 hour, then 4, then 16, then 64, and four times in all; a reading in which every model answered takes the mark off and replaces the earlier one. While the providers are out the post waits in the queue and nothing is filed. One ledger event a run that handed something back. Off: nothing is handed back, and a fallback reading stays until the pipeline version changes.",
  },
  archive_look: {
    env: "ARCHIVE_LOOK",
    default: true,
    description:
      "Lets the sync look once more at each post collected before 2026-12-30, newest first and without a model, once the queue is clear: at most 60 posts and 20 pages a run. A post goes back to the queue when its article, fetched again, states a measured figure the stored text lacks (the page filter cut a quarter of the text away, and lists and tables were not read), or shows that a stored line with a figure had its middle cut out, or when an older pipeline version read it and the heuristics now read a headline figure in it that its catalogue system lacks. The new reading replaces the earlier one, and the verifier decides as for any post. It also looks once at each post filed as a copy of another before 2027-01-02, when a near fingerprint was enough for that and its text was thrown away: the text is fetched again, at most 20 a run, and the post is read as a new one when it tells something the other does not. One ledger event a run that handed something back. Off: no post is looked at, and the archive stays as it was read.",
  },
  page_dates: {
    env: "PAGE_DATES",
    default: true,
    description:
      "Lets the sync ask the web pages stored without a publication date for the one their markup states, once the queue is clear: pages of sources we follow that a figure was read from, at most 10 a run and once each. The date decides which of an outlet's reports is its latest, and so which of its figures speaks; it also places in time the events the page tells of when it is read again, and two outlets with one photograph count as one source only when their reports are close in time. It is taken only when the page states one day, not later than the day we first stored the page, and still carries the article we stored. One ledger event a run that dated something, with an undo. Off: no stored page is asked, and one without a date counts by the day it was read. New pages are dated when they are collected either way.",
  },
  queue_drain: {
    env: "QUEUE_DRAIN",
    default: true,
    description:
      "Lets triage work the candidates that cannot resolve on their own, after each sync: a name that is no system, is learned as a negative, is unusable or missing is discarded at 7 days; a new name nobody corroborated, a match no model settled and a candidate no model reviewed are set aside at 30 days (a set-aside name is counted again, and promoted, when a second independent outlet reports it later); a match the deep model could not settle is put once to a model of another family; a candidate no model reviewed has its post handed back for analysis once (25 a run); and a new name that a reference list says is a missing system is promoted on one outlet. Every discard is marked automatic and never counts as an analyst's rejection; set-asides never count towards a learned negative. Off keeps today's rules only: corroboration, one adjudication, and the 7-day age-out of a candidate under 50 %.",
  },
  alias_drain: {
    env: "ALIAS_DRAIN",
    default: true,
    description:
      'Lets the alias loop set aside the candidate aliases that cannot resolve on their own, so they stop waiting for a person: a phrase that is a description (a name with qualifier words, such as "Shahed-type" or "older Shaheds") or another system\'s name at 7 days; one that fewer than two independent sources tie to the system, or that sources tie to another system as well, at 30 days. A set-aside alias stays a candidate, resolves nothing, never counts as an analyst\'s rejection or towards distrust, comes back by itself when a later report brings more independent sources (or its reason stops holding), and an analyst can return it from the dossier. It never approves anything: approval stays with the evidence gate. One ledger event a run that set something aside. Off sets nothing aside and returns nothing.',
  },
  taxonomy_healing: {
    env: "TAXONOMY_HEALING",
    default: true,
    description:
      'Lets the taxonomy loop map a propulsion string the lexicon does not know onto an existing term when two independent sources write a word of that term right next to it ("Hirth 3503 two-stroke engine"), no source writes another term there, and at least half of its use in the newest 200 posts, by post and by outlet, stands next to a known propulsion type (a quarter to keep a mapping); the aliases the loop added itself are not read as evidence. The string becomes an alias of the term, entries carrying it get the missing propulsion id, and nothing else changes; the loop never makes a new term. Rechecked weekly and withdrawn when the reports stop saying so: the alias goes, the ids it filled are cleared and the strings settled only through it are open again. An analyst who undoes a mapping on the Taxonomy page keeps that term from the string for good. Every mapping and withdrawal is written to the ledger; the cap starts at 1 and grows with the mappings that survived. Off maps nothing and withdraws nothing.',
  },
  taxonomy_drain: {
    env: "TAXONOMY_DRAIN",
    default: true,
    description:
      'Lets the taxonomy loop set aside the candidates that cannot resolve on their own, so the Taxonomy page lists only what is still open: a string that states no power plant ("not specified", "невідомо") or only a generic word ("engine") at once, one only a single outlet ever used at 30 days. A set-aside candidate is not a rejection: it resolves nothing, comes back by itself when a second outlet uses the string, and an analyst can return it from the page. It also settles a candidate the lexicon now resolves (an alias added since). One ledger event a run that changed something. Off sets nothing aside.',
  },
  gap_collection: {
    env: "GAP_COLLECTION",
    default: true,
    description:
      "Lets the system search the web for what it lacks and for what its loops wait for: a key figure for a system in the news that has no confirmed one (first on its maker's own site, where Wikidata has the address), a propulsion a recently reported entry has no value for, a next check its own brief lists, a reference system no kept post ever named, and a second source where a loop has one and needs two (a new name in the queue, an alias, an entry's scope). At most 10 searches a run and GAP_DAILY_SEARCHES a day (default 40); half of a run's searches are for missing figures, every other kind with something to search keeps one when there are that many, and the rest go to the kinds whose searches filled their gaps in the last 30 days. A page is fetched only from a public https host, and is stored as an ordinary pending post only if it passes the relevance gate and names the system searched for. An outlet known only through such posts is not yet counted as an established witness for identity decisions, and a figure from one is unconfirmed until an outlet the system follows states it, so results from monitored outlets are fetched first. Every search is written to the ledger and can be taken back there. Needs BRAVE_SEARCH_API_KEY or SEARXNG_URL; with neither the job reports a skip. Off searches and fetches nothing.",
  },
  notify: {
    env: "NOTIFY",
    default: true,
    description:
      "Lets the system send what needs a person, and a daily digest of what it decided, to the webhook the operator set in NOTIFY_WEBHOOK_URL (https, or http to localhost; no redirect is followed). It changes no catalogue data and each send is written to the ledger. Without NOTIFY_WEBHOOK_URL nothing is sent whatever this says. Off sends nothing; the Atom feed at /feed.xml is unaffected.",
  },
  identity_kind: {
    env: "IDENTITY_KIND",
    default: false,
    button: true,
    description:
      "Lets two readers from different model families say what an entry without a scope is: unmanned, counter-UAS, another product, or no system at all. A reader counts for an answer only while its errors with that answer, on names whose kind Wikidata gives, are proven under 10 %. Both must agree, each quoting a report that is filed under the entry and names it. A scope is then set, or the entry is retired when it has no figure that counts and no protection; at most 20 scopes and 3 retirements a run, starting at 1. Taken back when a reader is wrong with that answer on more than 10 % of at least 20 known names, or a quoted report is gone. An analyst's scope or restore is final. Every decision is written to the ledger. Off until it is switched on here; off reads nothing and leaves what was decided.",
  },
  picture_kind: {
    env: "PICTURE_KIND",
    default: false,
    button: true,
    description:
      "Tells from a picture whether it shows a drone, an aircraft or missile, a ground system, a vessel or no system, and lists it apart on the pages of systems of another kind: the tank on the page of an unmanned aircraft. An aircraft whose scope the catalogue does not know yet keeps its tanks, since many are fired from a vehicle, and loses ships and pictures without a system. Nothing is deleted, and it stays on its other pages; one set aside on every page it is on is read after the others by the image reader, except one in five. A thumb or a mark, or the image reader naming the system, outranks it at once, and so does a reader that saw something in flight, a wreck or a part where it sees no system. It learns from pictures whose system the image reader named in a post filed under it, and acts only after finding enough of what analysts took off systems' pages, which it has not learned from. It stops when more than one in ten of what it takes off a page is proven to belong there, by what analysts and the image reader say that it had not learned from, with room for the reader's own mistakes. At most 500 pictures per run.",
  },
  junk_filter: {
    env: "JUNK_FILTER",
    default: false,
    button: true,
    description:
      "Learns from the marks on the Images page (system, people, not relevant, a link) which pictures are of no use here, and lists such pictures apart on the systems' pages. Nothing is deleted; the image reader reads them after all others, except one in five. A mark, or a reading that shows a system, outranks it at once. A version acts only after finding enough on marked pictures it has not learned from, and the filter stops when more than one in ten of what it set aside is proven wrong, with room for the image reader's own mistakes. At most 500 pictures per run.",
  },
  incident_reading: {
    env: "INCIDENT_READING",
    default: false,
    button: true,
    description:
      "Lets a model read posts that report a strike, a shootdown, a sighting or a capture, for the Events page. It copies the place, the date and a quote, each kept only when it stands in the post; the place register gives the coordinates. It writes only while its answers to constructed posts hold the bar. An event of the main extraction that has a place and that it did not find in the same posts is marked and stays. Each run that read a post is one Ledger row with an undo. Off until it is switched on here; off reads nothing and leaves what was read on the page.",
  },
} as const;

export type AutonomySwitchName = keyof typeof AUTONOMY_SWITCHES;

/** Switches turned on and off on the Operations page: asked with `switchOn` (stored-switches). */
export type ButtonSwitchName = {
  [N in AutonomySwitchName]: (typeof AUTONOMY_SWITCHES)[N] extends { button: true } ? N : never;
}[AutonomySwitchName];
export const isButtonSwitch = (name: AutonomySwitchName): name is ButtonSwitchName =>
  "button" in AUTONOMY_SWITCHES[name];

export const AUTONOMY_SWITCH_NAMES = Object.keys(AUTONOMY_SWITCHES) as AutonomySwitchName[];

/** Instrumentation within sources:sync. Explicit opt-in; it does not switch the loop itself. */
export function dispatchCaptureEnabled(): boolean {
  return process.env["DISPATCH_CAPTURE"] === "on";
}

/** Opt-in metadata for analysis of rows already enrolled by scheduled dispatch capture. */
export function dispatchClaimLineageEnabled(): boolean {
  return process.env["DISPATCH_CLAIM_LINEAGE"] === "on";
}

/**
 * What the catalogue repair does after a sync: `off` skips it, `preview` gives the same report
 * and writes nothing, anything else (unset included) writes. On unless told otherwise, like the
 * switches above; three states, so it is not one of them, and it is still defined here and read
 * nowhere else. A run writes at most `CATALOG_REPAIR_MAX_ENTRIES` entries, and changes the links of at
 * most as many deals, so a new repair rule
 * reaches the stored catalogue over several syncs and never all of it at once.
 */
export type CatalogRepairMode = "preview" | "on" | "off";

export function catalogRepairMode(): CatalogRepairMode {
  const mode = process.env["CATALOG_REPAIR"]?.trim().toLowerCase();
  return mode === "preview" || mode === "off" ? mode : "on";
}

/** The most entries one sync's catalogue repair writes; the rest follow on later syncs. */
export const CATALOG_REPAIR_MAX_ENTRIES = 100;

/** Whether the named loop switch is on, read from its environment variable at call time. */
export function autonomySwitchEnabled(
  name: Exclude<AutonomySwitchName, ButtonSwitchName>,
): boolean {
  const definition = AUTONOMY_SWITCHES[name];
  const raw = process.env[definition.env];
  if (raw === undefined || raw.trim() === "") return definition.default;
  return raw.trim().toLowerCase() !== "off";
}
