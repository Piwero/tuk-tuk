# ADHD Phase 4 moderated evaluation protocol (#575)

Status: **protocol prepared; no sessions have been run.** No participant,
consent, session or finding exists. The #536 formative-evaluation release gate
is **unmet** until real, consenting participants complete sessions and the
findings below support a retain/revise/stop recommendation.

## Purpose

Compare manual and assisted first-action (Check Item breakdown) and capture
(brain dump to Tasks) on usefulness and burden. Measure clarity and comprehension,
not generated volume or time in the app. Makes no clinical or efficacy claim.

## Ground rules

- Opt-in participation. Written, informed consent before any session. A
  participant may skip any task or stop at any time.
- No diagnosis question and no diagnosis disclosure. Preferences are recorded
  only as self-described (for example "dislikes timers", "declines Assist").
- Synthetic Tasks and brain-dump text only, supplied by the moderator. Do not
  use participants' real Tasks. Real content goes to a provider only with
  explicit consent, and never by default.
- Use a dedicated test User on a non-production instance. No analytics SDK, no
  persistent Assistant transcript, no screen recording unless separately consented.
- Keep notes de-identified (P1, P2, ...). Store no names, emails or contact
  details with findings; keep the consent record separately, outside the repo.
- Recruit people with differing preferences, including people who decline
  Assist or dislike timers and reminders. Declining Assist is a valid
  outcome: they complete the manual arm only.

## Design

Within-participant, order alternated between participants (A/B). Each
participant does equivalent synthetic tasks in both arms.

| Task | Manual arm                                     | Assisted arm                                               |
| ---- | ---------------------------------------------- | ---------------------------------------------------------- |
| 1    | Add Check Items to a vague Task by hand        | Suggest steps, then review, edit, reject or accept         |
| 2    | Turn a synthetic brain dump into Tasks by hand | Brain-dump review: edit, choose date or no date, save each |
| 3    | State the first action to start                | Same, after the arm's flow                                 |

Run a baseline of the manual arm first; set no numerical target until the
baseline is known.

Cover these situations in the assisted arm: provider disclosure shown before
send; an ambiguous date in the brain dump; a duplicate proposed title; a
provider failure (moderator disables the provider) and manual fallback; refresh
with unaccepted drafts; the external accountability entry near Focus.

## Measures

Record per participant and arm:

1. **Useful accepted steps**: accepted Check Items or Tasks the participant
   calls useful, over the number proposed. Report the ratio, not the count.
2. **Correction burden**: edits, rejections and re-requests per accepted item;
   participant's 1-5 rating of effort to fix.
3. **First-action clarity**: can the participant name their next action
   unprompted, and 1-5 self-rating of clarity.
4. **Comprehension** (ask in the participant's own words, score correct, partly
   or not):
   - Which provider receives text, and what context is sent.
   - Unaccepted drafts are temporary and not saved.
   - How to tell a saved draft from an unsaved or failed one.
   - Accountability link opens an external service, sends no Task details and books nothing.
5. **Self-reported burden**: 1-5 rating after each arm; free comments.

Do not use suggestion count, session length or engagement as a benefit measure.

## Findings template (de-identified)

```
Participant: P<n>   Order: manual-first | assisted-first   Declined Assist: yes/no
Self-described preferences: ...
Per arm: useful-accepted ratio, corrections per item, clarity (1-5), burden (1-5)
Comprehension: provider/context, ephemeral, save outcome, external link (correct/partly/not)
Observed: ...
Hypotheses (kept separate from observed): ...
Limitations: ...
```

## Decision criteria

State findings as observed results, limitations and hypotheses, kept apart.

- **Retain**: useful-accepted ratio and clarity at least match the manual
  baseline, correction burden is not excessive, and participants correctly
  understand provider/context, ephemeral drafts, save outcomes and the
  external link.
- **Revise**: usefulness is shown but burden is high or a boundary is
  misunderstood by some participants; list specific follow-up issues.
- **Stop**: little useful acceptance, or the boundaries are widely
  misunderstood, or participants report added pressure.

Excessive correction burden or misunderstood privacy/acceptance boundaries
mean the #536 release gate cannot be declared met.

## Results

None yet. Sessions pending real, consenting participants and a human moderator.
Do not close #575 or edit #536 until results and a recommendation are recorded here.
