/**
 * The background jobs and when they run. One list: vite.config.ts builds Nitro's schedule from
 * it, and the evaluation page shows each job's status from it, so the two cannot disagree.
 * Cron fields are minute, hour, day of month, month, day of week, in the server's clock (UTC in
 * the container).
 */
export interface ScheduledTask {
  name: string;
  cron: string;
  label: string;
  /** When it runs, in words. */
  every: string;
  does: string;
  /**
   * The autonomy switch (AUTONOMY_SWITCHES in shared/infra/autonomy/switches.server.ts) that
   * turns this job's autonomous step off. A name only: this file is client-safe and must not
   * import the server module that defines the switches.
   */
  switch?: string;
}

export const SCHEDULED_TASKS: readonly ScheduledTask[] = [
  {
    name: "sources:sync",
    cron: "*/15 * * * *",
    label: "Source sync",
    every: "every 15 min",
    does: "Polls the monitored sources and ingests new reports. A run stops starting AI work after 8 min, so ticks never overlap. A run in which no source could be reached counts against no source. Each run also repairs the catalogue: an unknown origin is filled when two independent sources agree and none disagrees, an unknown or stored one is set to another country when at least five independent sources give it and five for each that gives any other (never against an analyst, an import or the maker's other systems; taken back under three to one), and one that no report, import, maker or analyst gives is withheld as unknown when a report contradicts it, and a figure an earlier re-read dropped is put back when its post still states it, the latest reading does not contradict it and today's checks verify it. An event stored without the date its reports state, or with another one than their wording gives today, is corrected, and joins the event it then turns out to be. The aircraft's own name, class or builder that was read as its engine is taken off the parts. A post read while a model it was owed did not answer is read again when the queue is clear (switch degraded_reread), and so is, once, a post that names electronics or an engine maker and was read while the parts a model named were still dropped. The run is an alert, not ok, when half the sources are paused or none has answered for 3 hours.",
    switch: "autocorrect",
  },
  {
    name: "sources:relevance",
    cron: "32 * * * *",
    label: "Relevance recovery",
    every: "hourly at :32",
    does: "Checks the relevance gate against itself: a model reads up to 20 posts the gate dropped (spread across sources, still holding their text for 14 days) and a post that names a specific system verbatim goes back to the queue, where the ordinary pipeline decides. Measures the gate's miss rate with injected known-relevant controls, learns a literal hint term from true misses (three misses, two outlets, under 2 % of dropped posts) and withdraws one whose admitted posts rarely name a system. Counts against the daily output ceiling.",
    switch: "relevance_recovery",
  },
  {
    name: "evaluation:shadow",
    cron: "35 * * * *",
    label: "Shadow scoring",
    every: "hourly at :35",
    does: "Scores shadow rules on newly ingested reports, and auto-activates the ones that meet the bar (unless RULES_AUTOPROMOTE=off).",
    switch: "rules_autopromote",
  },
  {
    name: "sources:gaps",
    cron: "3 */6 * * *",
    label: "Gap collection",
    every: "every 6 hours at :03",
    does: "Searches the web for what the catalogue lacks and for what its loops wait for: a key figure (range, speed, endurance, payload, weight) or a propulsion a recently reported entry has no value for, a next check its own brief lists, a reference system no kept post has ever named, and a second source where a loop has one and needs two (a new name in the queue, an alias one source ties to an entry, a scope one source gives an entry). At most 10 searches a run and a daily budget (GAP_DAILY_SEARCHES, default 40); every kind with something to search keeps one search when the run has that many (with fewer, the kinds that filled least wait), and the rest go to the kinds whose searches filled their gaps in the last 30 days. A page on a host of many authors (a social platform, a code or blog host) is filed under the host, never under a monitored channel there. For an alias or a scope, results from an outlet the system already monitors are fetched first. A target is not searched again for 14 days, nor for 60 after two searches that gave nothing. At most 3 results a search are fetched, only from a public https host, and a page is stored as an ordinary pending post only when it passes the relevance gate and names the system searched for; the ordinary pipeline analyses it. An outlet known only through these posts is not yet an established witness for identity decisions. Needs BRAVE_SEARCH_API_KEY or SEARXNG_URL, otherwise the run is reported as skipped. No AI call. Each search is a gap_searched ledger event and is the loop's memory; there is no withdrawal event, because what it adds is posts, whose contribution to the catalogue is withdrawn by re-analysis or retraction and which an analyst can discard in the feed.",
    switch: "gap_collection",
  },
  {
    name: "identity:aliases",
    cron: "20 * * * *",
    label: "Alias identity",
    every: "hourly at :20",
    does: "Approves a candidate alias when two independent sources tie it to the system and none to another, takes an approval back when the archive stops saying so (and re-reads the posts filed through it), at most ten approvals a run. A name another entry holds as a verified alias is not approved while the merge gate does not hold the two entries apart. A stored alias nobody decided on that is another entry's own name goes back to being a candidate when the merge gate holds the two entries apart on the catalogue's own word (a family and its member, an active relation, entries marked as different, a rejected merge) and fewer than two independent sources say the two names are one system; where the merge gate holds nothing against the pair, the merge loop decides it. The same for a name two entries store and neither is called: a numbered name is the member's and one without a number the family's, a name built on what only the other entry is called is that entry's, and otherwise it is the entry's two independent sources tie it to; one that nothing settles stays on both. The same for a stored alias that only describes a family (\"jet Shahed\") or lists another entry's names (\"Dan / Дань\"): it is that entry's. The posts that reached the entry only through the name are read again, 25 a run. At most one demotion a run at first; it is taken back when no other entry is called that, or holds it, any more, or the merge gate stops holding the two apart, and an analyst who approves the alias keeps it for good. The same for variant relations (two independent sources say one system is a variant of another, none against), at most three a run; a stored variant link nobody decided on goes back to being a candidate when the entry's own link names another parent, or the other entry's says it is the variant of the two, when the two are numbered models of one series (CH-7 and CH-47), or when it stood on an alias since taken back and neither the entry's name nor its maker ties the two (one a run at first, never the same one twice; it is put back when the links stop contradicting it, or by an analyst on its Ledger row or the dossier). With the alias_drain switch on it also sets aside the candidate aliases that cannot resolve (a description such as \"Shahed-type\" or another system's name after 7 days; one that fewer than two independent sources tie to the system, or that sources tie to another system as well, after 30), which comes back when a later report brings more independent sources or an analyst returns it, and writes one alias_set_aside ledger event for a run that did. A set-aside alias is not a rejection. An analyst's verdict always outranks it.",
    switch: "identity_autoapply",
  },
  {
    name: "identity:review",
    cron: "7,22,37,52 * * * *",
    label: "System review",
    every: "every 15 min",
    does: "A model reads one system through every report that mentions it and proposes its aliases and relations, each with a verbatim quote that is checked against the post. Proposals only: an alias still needs the evidence gate. A system no model could answer about waits a day. Counts against the daily output ceiling.",
    switch: "identity_review",
  },
  {
    name: "identity:merges",
    cron: "40 * * * *",
    label: "Merge identity",
    every: "hourly at :40",
    does: "Merges two entries as a redirect when a shared Wikidata item, two independent sources stating the names equivalent, a verified alias, or a designation with the entry's own nickname added (FP-5 and FP-5 Flamingo; not when another entry has the nickname or adds another word to the designation) shows them to be one system, and no hard block applies (an active relation, a different-systems mark, a numbered sibling, a bare base and a numbered model of it, well-sourced figures far apart that no report equating the names outweighs, an analyst's rejection). At most one cautioned merge a run, and the cap grows with the merges that survived a daily recheck. A merge is withdrawn when its reason stops holding, its ledger event says why, and the posts filed under it since are re-read. An analyst's undo rejects the pair for good.",
    switch: "identity_merge",
  },
  {
    name: "identity:splits",
    cron: "47 * * * *",
    label: "Split identity",
    every: "hourly at :47",
    does: "Splits a name form off an entry when two independent sources state it is a variant of that entry, none contradict it, and figures were filed under the entry through that name. The name becomes its own entry with a variant relation, and the posts filed through it are re-read so their figures move there. Rechecked daily: a split whose evidence is gone is redirected back into its parent and the name returned. An analyst who merges a split back rejects it for good. The cap grows with the splits that survived.",
    switch: "identity_split",
  },
  {
    name: "sources:discover",
    cron: "20 1 * * *",
    label: "Source discovery",
    every: "daily 01:20",
    does: "Adds a source the archive keeps pointing at: a Telegram channel or outlet cited in three relevant posts by at least two independent monitored outlets, after a real fetch parses five posts and one passes the relevance gate. An added source is on probation for 21 days and is turned off when it yields no relevant posts. An analyst's removal or switch-off is never overridden. The cap grows with the additions that survived.",
    switch: "source_discovery",
  },
  {
    name: "identity:families",
    cron: "5 2 * * *",
    label: "Family classes",
    every: "daily 02:05",
    does: 'Classes an entry a family (an umbrella over its variants) when two or more entries are its verified variants, it has few well-sourced figures of its own, its name carries no numbered designation, and two independent sources use the name generically ("Lancets", "Shahed-type drones"). Rechecked daily: a class whose evidence is gone is withdrawn. An analyst who sets or clears the class owns it. The cap grows with the classes that survived.',
    switch: "identity_family",
  },
  {
    name: "identity:retire",
    cron: "58 2 * * *",
    label: "Retire entries that are not systems",
    every: "daily 02:58",
    does: 'Retires a catalogue entry whose name today\'s rules say is not a system (an organisation, unit or outlet name, a bare class phrase such as "Droni", or a name that stands for several systems the catalogue has: a family described, "Shahed-type drones", or its members listed, "Geran-4/5") when no analyst has touched it, it is no seed or reference entry, no merge or variant link involves it (other than to what such a name stands for), and no analyst restored it before. The entry is left out of every reader\'s catalogue but keeps every claim, and its name is kept out of the Queue so a report using it does not promote a twin. Rechecked daily: an entry whose name no longer fails, or that gained a protection, is restored. An analyst can restore any entry from the Catalog page and it is never retired again. At most one a run at first; the cap grows with the retirements that survived.',
    switch: "identity_retire",
  },
  {
    name: "identity:scope",
    cron: "27 * * * *",
    label: "Scope of entries",
    every: "hourly :27",
    does: 'Sets an entry\'s scope (unmanned, counter-UAS or other) when two independent sources describe it with a word bound to its name ("Shahed-136 drone", "Patriot air defense system", "Iskander-M ballistic missile") and its rival scopes have at most a quarter as many sources; the entries reported most recently come first, and nothing is set when the reports do not settle it. A scope in force is rechecked weekly and withdrawn when that stops holding. An analyst who sets or clears the scope owns it. The cap starts at 1 and grows with the scopes that survived.',
    switch: "identity_scope",
  },
  {
    name: "identity:flight-profile",
    cron: "12 2 * * *",
    label: "Flight profile",
    every: "daily 02:12",
    does: 'Sets the ballistic flight profile on an entry whose scope is "other" when two independent sources call it a ballistic missile with the words bound to its name ("Iskander-M ballistic missile") and no source calls it another kind of missile (cruise, anti-ship, anti-tank, air-to-air) or unmanned. A family or an entry with variants gets none. The profile swaps the plausible bounds of speed, altitude, range and weight for a ballistic missile\'s, so setting it and taking it back both redo the bounds check of the entry\'s figures. A profile in force is rechecked weekly and withdrawn when that stops holding. An analyst who sets or clears the profile owns it. The cap starts at 1 and grows with the profiles that survived. No AI call.',
    switch: "identity_flight_profile",
  },
  {
    name: "taxonomy:review",
    cron: "52 * * * *",
    label: "Taxonomy",
    every: "hourly at :52",
    does: "Maps a propulsion string the lexicon does not know onto an existing term when two independent sources write a word of that term right next to it (\"Hirth 3503 two-stroke engine\"), none writes another, and at least half of its use in the newest 200 posts, by post and by outlet, stands next to a known propulsion type (a quarter to keep a mapping); the string becomes an alias of the term and entries carrying it get the missing propulsion id. Never makes a new term. A mapping in force is rechecked weekly and withdrawn when the reports stop saying so, which also opens the strings settled only through its alias, and an analyst's undo on the Taxonomy page keeps that term from the string for good. A mapping the built-in lexicon has caught up with is settled as the lexicon's. With the taxonomy_drain switch on it also sets aside candidates that state no power plant or only a generic word, and ones a single outlet used after 30 days; a second outlet brings one back. At most 40 candidates read a run; the cap on mappings starts at 1 and grows with the ones that survived. No AI call.",
    switch: "taxonomy_healing",
  },
  {
    name: "identity:jury",
    // Early on purpose: the readers' output is counted per day, from the provider account's reset
    // (21:55 UTC) or midnight UTC, and by 05:40 the hourly readers had spent it, so the brake read
    // nothing (2026-12-13).
    cron: "40 0 * * *",
    label: "AI brake on identity decisions",
    every: "daily 00:40",
    does: "Two AI readers from different model families each read, blind, up to ten applied identity decisions (cautioned merges first, then a daily draw) and ten hard controls whose answer is known (numbered siblings, entries an analyst marked different, aliases and merges an analyst confirmed). A reader votes only once its control error is under 10 % at 95 % confidence. When both voting readers say a decision was wrong, each quoting the reports, it is withdrawn through its loop's own withdrawal and counts as a reversal. It never lets a loop act. Spends from the second reader's output tokens for the day.",
    switch: "identity_jury",
  },
  {
    name: "identity:duplicates",
    // After the brake, and early in the UTC day for the same reason.
    cron: "26 1 * * *",
    label: "Duplicate jury",
    every: "daily 01:26",
    does: 'Two AI readers from different model families each read, blind, up to five possible-duplicate pairs the deterministic gate could not decide (the pair not read for 30 days, or with new reports since; one a reader did not answer about is asked again the next day), but only once both have earned a vote on the hard controls; until then it asks controls and decides nothing. Both saying "same", each quoting a report that names both entries, merges the pair through the merge gate (a hard block still refuses; at most one such merge a run, under the merge loop\'s earned-trust cap). Both saying "different" marks the pair as two systems on both entries. Anything else changes nothing. A mark is withdrawn when an analyst merges the pair or the gate gains a strong reason, and the AI brake and the invariants can withdraw both kinds. An analyst\'s decision is never touched.',
    switch: "identity_duplicate_jury",
  },
  {
    name: "identity:invariants",
    cron: "30 2 * * *",
    label: "Catalogue invariants and breaker",
    every: "daily 02:30",
    does: "Checks the catalogue for what must stay true (a verified alias in one identity group, no relation cycle or second family, no different-systems pair or variant link inside a merge group, no origin without a report, an import, a maker or an analyst behind it, no automatic family without two variants) and takes back the autonomous decision that made a violation possible, through its loop's own withdrawal. When a category's reversal rate has paused it, also takes back what it applied in the last day. At most twenty withdrawals for violations a night. An analyst's decision is never taken back, and a violation nobody's decision explains is only reported, listed in the run's ledger event with where it stands.",
    switch: "identity_invariants",
  },
  {
    name: "spec-keys:review",
    cron: "12,42 * * * *",
    label: "Spec key review",
    every: "every 30 min",
    does: "A model reads twenty spec keys nothing maps yet and says which measurement each is. A reading is applied only when the data bears it out (the claims carry the measurement's unit, the key or the quotes name it), at most five a run, and the identity job's re-check takes it back when the data stops saying so. A key a reader calls the measurement itself is put to a different reader on a later run and folded into the plain figure when both agree and no entry shows two figures; it is not asked about while too few claims would stay under the key for the re-check to keep it. Counts against the daily output ceiling.",
    switch: "spec_key_review",
  },
  {
    name: "dossier:briefs",
    cron: "10 * * * *",
    label: "Dossier briefs",
    every: "hourly at :10",
    does: "Writes the AI brief of up to 20 entries a run, stopping after 8 minutes or when the briefs' output tokens for the day are used, whichever comes first. It takes entries whose brief is missing or whose facts changed since it was written, entries with reports in the last week first. An entry with nothing to brief (no claims, organisations, components, activity or report on the timeline) is not due, and a stored brief that holds the text [object Object] counts as missing. An unchanged entry is never rewritten however old its brief is. A brief that does not parse is not stored and the previous one stays; an entry that changed while the model was reading is left for the next run. Derived text, not a decision about the catalogue: no ledger event, this task run is the record.",
    switch: "brief_refresh",
  },
  {
    name: "media:sweep",
    cron: "30 3 * * *",
    label: "Image sweep",
    every: "daily 03:30",
    does: "First puts the posts right: a post that holds one picture in several sizes keeps the largest, and a picture an analyst removed is taken off every post that still carries it, in any size. Then deletes the stored bytes of pictures no post refers to any more (the post expired, a repost was folded into the first post, or the post kept another size), once they are a day old, and keeps the record so the list of what was stored stays whole. An analyst's removal mark is never changed here and the picture is never stored again. Counts files on disk that have no record and leaves them alone. Writes one ledger heartbeat per run.",
    switch: "media_collection",
  },
  {
    name: "media:read",
    cron: "17 * * * *",
    label: "Image reading",
    every: "hourly at :17",
    does: "Has a vision model read up to twenty stored pictures of processed or media-led posts, newest posts first, inside a daily output ceiling. The reading is kept on the picture. The text read in it is copied to the posts that carry the picture, apart from the post's own text, unless it holds instruction-like text; a post whose text could now carry a figure goes back for analysis once. The model sees the picture and a list of catalogue names, never the post's text. Then it runs the image reader's controls. Needs a <PROVIDER>_VISION_MODEL for a provider that has a key; with none, the run says so and reads nothing. One ledger event per post that got text, one heartbeat per run.",
    switch: "image_reading",
  },
  {
    name: "incidents:read",
    cron: "4,19,34,49 * * * *",
    label: "Incident reading",
    every: "every 15 min at :04",
    does: "Has a model read posts that are worded like an attack, also those that name a system and those the relevance gate turned away, and copy out each strike, shootdown, sighting or capture with its place, date and a quote. A part that is not in the post is dropped; the place register, never the model, gives the coordinates. At most 20 posts a run: the last two days first, then 30 days back while at most 30 posts wait to be read by the ordinary pipeline for the first time, those behind the events of the main extraction before the others, each under its own daily output ceiling. An event with a place whose posts it has read without finding it stays on the page, marked. It writes only while the provider, model and prompt it runs with hold the bar on constructed posts whose answer is known: at least 80 % of the incidents found and at most one invented; four are asked again a day, and below the bar it stops by itself. After each run a reading dated after its post, or whose place lies only outside the country it gives, is withdrawn. One ledger event per run that read a post, also when it found nothing there, with an undo. Off until it is switched on on the Operations page.",
    switch: "incident_reading",
  },
  {
    name: "media:review",
    cron: "20 4 * * *",
    label: "Image second reader",
    every: "daily 04:20",
    does: 'A vision model from another provider looks at up to ten stored pictures whose reading says they resemble a catalogue entry, without the first reader\'s answer or the post, and names what it sees from the same short list. The same entry marks the note "second reader agrees"; another entry or none strikes the note and keeps it with the reason, with one ledger event. A resemblance is only a displayed say-so that no gate reads, so nothing in the catalogue changes. Needs a vision model for two providers; counts against the image output ceiling.',
    switch: "image_review",
  },
  {
    name: "verification:run",
    cron: "50 * * * *",
    label: "Claim verification",
    every: "hourly at :50",
    does: "Checks claims against their posts over the whole archive: new claims, claims a verifier upgrade has to re-check, and claims linked back to a post. Rewrites only what changed.",
  },
  {
    name: "verification:ai",
    cron: "55 * * * *",
    label: "Second reader",
    every: "hourly at :55",
    does: 'An independent model checks the claims the deterministic checks left uncertain, and every audited claim, within the daily output ceiling. An answer lost because the passage it quoted was not found in the post, and was not kept, is asked for once more, two posts an hour. A post is asked about three claims at a time, up to 40 questions a run; a question no model that may read it could answer, though they answered others, waits a day, and its claims are then asked about one by one. While every model that may read a post is paused the run waits for one, ten minutes at most in all. A run that leaves more posts for want of an answer than it reads is marked as an alert. It never changes a claim\'s deterministic state. Where its injected controls earn it, its "supported" confirms an uncertain claim and its "contradicted", with a passage from the post, takes an uncertain claim out of the count (shown, not hidden); both are re-stamped every run and taken back when a stratum drifts or AI_VERIFIER_VOTE is off.',
    switch: "ai_verifier",
  },
  {
    name: "verification:challenge",
    cron: "40 * * * *",
    label: "Challenger",
    every: "hourly at :40",
    does: "Settles the second reader's contradictions its own controls do not back: up to 15 posts an hour where the reader contradicted an uncertain claim, quoting the post, without an objection of its own, are read blind by a model of another family than the reader and every extractor. When it contradicts too, quoting the post, and its own true controls in the stratum keep false objections within 5 %, the claim is taken out of the count (shown, not hidden); anything else changes nothing, and it never confirms a claim. Also answers up to 10 true controls of its own an hour. Under the readers' daily output ceiling.",
    switch: "ai_challenger",
  },
  {
    name: "verification:controls",
    cron: "25 * * * *",
    label: "Verifier controls",
    every: "hourly at :25",
    does: 'Shows the second reader verified claims of three kinds and records its answers, within the same daily output ceiling: a figure changed to one its post does not contain, a claim asked about another system the post does not name (a "supported" on either is a false support), and the claim unaltered (a "contradicted" is a false objection). These rates, per attribute family and language, decide which votes the reader holds. An uncertain claim the reader supported is also used, for the changed figure only: that answer is wrong whatever the claim is. Asks up to twenty an hour, one per post; a claim may be asked once as each kind, never twice as the same kind. First come the families and languages where a vote would confirm claims the reader has already supported, the most claims per missing answer first; then those furthest from a decision. After them it asks up to five controls shaped like the errors real claims have, until each kind has 100 answers or no more claims to ask, and only while under half of the day\'s ceiling is used: a figure asked about as another measure of the same system, a claim asked about another system the same post names, and a constructed sentence about one flight asked about as a specification. These are measured only and move no vote; letting them hold a vote back is the owner\'s decision, once the rates are known. Changes no claim itself.',
    switch: "ai_verifier",
  },
  {
    name: "evaluation:run",
    cron: "15 3 * * *",
    label: "Heuristic evaluation",
    every: "daily 03:15",
    does: "Evaluates the heuristic on a sample and saves the report behind the trend charts.",
  },
  {
    name: "evaluation:health",
    cron: "45 3 * * *",
    label: "Health check",
    every: "daily 03:45",
    does: "Compares the latest evaluation with earlier ones and raises an alert on a regression.",
  },
  {
    name: "evaluation:rules",
    cron: "15 4 * * *",
    label: "Rule supervision and mining",
    every: "daily 04:15",
    does: "First brings the database's known answers up to the git corpus files: a new fixture is added, a corrected one supersedes the imported or harvested version (never one a person decided or rejected), one removed from the files is kept and counted. Then a circuit breaker over recently activated rules, then returns rules quarantined a week ago to shadow for another chance, then mines new rule hypotheses, proposes them, and sandboxes up to six proposed rules a run, the ones that have waited longest first.",
    switch: "rule_probation",
  },
  {
    name: "evaluation:recall",
    cron: "40 1 * * 1",
    label: "Recall against reference",
    every: "weekly, Monday 01:40",
    does: "Compares the catalogue with the Wikidata and Wikipedia reference of Ukrainian and Russian unmanned systems and asks the whole archive whether each missing one was ever named, so a pipeline miss (a post names it, no entry exists) is told apart from a collection miss (no kept post names it). Changes no catalogue data. The list of missing systems is what a gap-collection loop searches for.",
  },
  {
    name: "evaluation:external",
    cron: "17 2 * * *",
    label: "External answers",
    every: "daily 02:17",
    does: "Reads Wikidata for catalogue entries (about 250 a night, in turn, so the catalogue is covered every week): an item that is a drone or counter-drone class (directly or up to three superclass steps), whose label or alias shares a name key of at least four characters with exactly one entry, and whose maker, when both name one, is the entry's. Each single, unqualified figure it states for range, speed, cruise speed, ceiling, payload, wingspan, length, height, width or diameter is converted to the catalogue's unit; where a catalogue claim gives the same figure and its quote is in its post, with a name both sides answer to, that post becomes a known answer: Wikidata's value, the shared name, the post's text, origin external. At most three posts per item; the run's cap grows by one per ten answers that stood a day and falls when they are taken back. Every answer in force is checked again against Wikidata each night and withdrawn when the item no longer states the figure or no longer matches. The known-answer probes read these answers beside the git corpus, and the probe brake counts them. An analyst's rejection of the claim keeps its post out. No AI call; only Wikidata's API is fetched.",
    switch: "external_answers",
  },
  {
    name: "evaluation:probes",
    cron: "50 2 * * *",
    label: "Known answers",
    every: "daily 02:50",
    does: "Runs up to 30 posts whose answer is known (the git corpus: figures each post states, figures it must not yield, the system it names; the audit seed set's answered claims; and variants of the git posts made without a model: a figure in another unit, a figure's sentence cut, another system's figure added) through the production chain - the same extractors, model route, prompt, normalization, evidence brake and catalogue matching - without writing anything, and grades what would have been stored: a figure found on the right system, missed, or wrong (a false figure, or a figure or post filed under another system). The posts probed longest ago go first. Its own daily output ceiling, apart from the readers'. It changes nothing itself. Two things read its graded results, never the seed-set posts (switch probe_brake): a model route is withdrawn when the posts probed before and after it read worse, and the re-read of the archive after a new pipeline version waits for the probes and is held while they read worse.",
  },
  {
    name: "verification:paths",
    cron: "53 2 * * *",
    label: "Verifier paths",
    every: "daily 02:53",
    does: "Once per verifier version, builds constructed errors on up to 100 real posts for each of the four ways the identity check passes a claim (under 60: too few to tell). A path they pass too often on is held: its claims turn unconfirmed and go to the second reader. Errors the test suite already knows a path lets through are shown, not counted. A hold ends under a later verifier version measured within budget, or when the owner releases it. No AI call.",
    switch: "verifier_path_brake",
  },
  {
    name: "evaluation:routes",
    cron: "40 4 * * *",
    label: "Model routing",
    every: "daily 04:40",
    does: "Chooses which configured provider and model extraction tries first, from each model's verified rate and cost per verified claim over 30 days (a challenger needs 200 verdict-carrying claims, a rate not worse and 15 % lower cost, or equal cost and a clearly better rate), through a model_route proposal. It only reorders the configured chain. Takes a route back when its pair leaves the chain or its rate drops more than 3 points, and when the known-answer probes read the same posts worse since it was applied (switch probe_brake; that pair is not chosen again under the same pipeline version); one change per tier per day, and a rest of 7 days after a withdrawal.",
    switch: "model_route",
  },
  {
    name: "evaluation:hints",
    cron: "10 5 * * *",
    label: "Extraction hints",
    every: "daily 05:10",
    does: "Lets extraction learn from the system's own checks. A hint is one sentence of a closed set in code, given beside the versioned prompt, for one fault: a figure whose unit the text does not carry (per attribute family), or a quote that is not in the post. A language with no trial starts one for the fault the largest share of its posts show (at least 100 posts in 30 days, a tenth failing): half its posts get the hint, and every post is stamped with its arm. The hint is applied, through a prompt proposal, when its arm shows the fault less (Fisher's exact test, one-sided, judged when the arms reach 100, 200, 400 and 800 posts with 1 % split over the four looks) and keeps at least nine tenths of the verified figures per post; a trial with no answer at 800 posts an arm or in 60 days is set aside. An applied hint goes to nine posts in ten and is withdrawn when the tenth held out does better, when fewer of its posts keep a verified figure, or when the known-answer probes in its language read worse since it was applied; it is not tried again under the same pipeline version. No model writes a hint and no post text enters one.",
    switch: "extraction_hints",
  },
  {
    name: "ops:analytics",
    cron: "17 * * * *",
    label: "Analytics history",
    every: "hourly at :17",
    does: "Sample catalogue quality, queues, loop caps, runtime and storage for Analytics.",
    switch: "analytics_history",
  },
  {
    name: "ops:notify",
    cron: "2 * * * *",
    label: "Notifications",
    every: "hourly at :02",
    does: "Tells the operator's webhook (NOTIFY_WEBHOOK_URL) what needs a person: a job that failed its last two runs or is overdue, a loop paused by its reversal rate, a daily output ceiling reached, a provider outage. Each alert is sent once, repeated at most once a day while it stands, and followed by a resolved message when it clears. At the first run after 06:00 UTC it also sends a digest of the last 24 hours: decisions counted per kind, every withdrawal, the alerts standing. Each send is a notification_sent ledger event, so a restart sends nothing twice; a failed send is retried next run. Changes no catalogue data. Without NOTIFY_WEBHOOK_URL the run is a skip; the Atom feed at /feed.xml works either way.",
    switch: "notify",
  },
  {
    name: "ops:heartbeat",
    cron: "*/10 * * * *",
    label: "Heartbeat",
    every: "every 10 min",
    does: "Pings the operator's outside watcher (HEARTBEAT_URL, for example a healthchecks.io check) while the server answers and its database answers within 3 s. The watcher alerts when the pings stop, which is the one alarm that still arrives when the machine, Docker or the app is down. An unhealthy server sends no ping and records the run as an alert. Without HEARTBEAT_URL the job does nothing and records no run. Changes no data; the address is never shown.",
  },
];
