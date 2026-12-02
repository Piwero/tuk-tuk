# Feedback is triaged in-app and posted to GitHub by an Admin

## Status

Accepted. Spec: issue #613; first ticket #614. Amends:

- [0020](0020-github-fine-grained-personal-access-tokens.md): tuk-tuk still
  reads GitHub live, but gains exactly one write path: creating an issue in
  the configured repository, triggered by an Admin.
- [0018](0018-multi-user-row-level-isolation.md): Admins read every User's
  Feedback. It is the one exception to "being Admin grants no access to
  other Users' data".

## Context

Users who hit a bug or want a feature have no way to tell the Admin from
inside tuk-tuk. The repository is public, and what Users write can contain
personal data, so raw reports must never go straight to GitHub.

## Decision

- A **Feedback** is a User's report, of one **Feedback Kind** (Bug or
  Feature Request), with a description and client-captured context (app
  version, route, user agent, viewport, client time). It starts **New** and
  ends **Posted** or **Dismissed**.
- Feedback stays in tuk-tuk. An Admin triages it in-app and only then posts
  it to GitHub, as a draft they wrote, with their own GitHub Token. That
  creation of an issue is the single GitHub write path; nothing else is
  commented, labelled, merged or closed.
- Which Users may send Feedback is an Admin's decision: a **Can send
  Feedback** flag on User, off by default (including on upgrade), set only
  through the admin users API. It is not one of the User's own settings.
  Admins can always send. The effective value is on `/auth/me`.
- A User may send at most 10 Feedback per rolling 24 hours.
- Feedback rows are not owned in the sense of ADR 0018's row filter, which
  would hide them from Admins. The table carries a plain `user_id`, and
  every query for a User's own Feedback filters on it explicitly; Admin
  queries read all rows. Deleting a User deletes their Feedback.
- Web only: non-browser clients cannot send Feedback (ADR 0014).

## Considered options (and why they were rejected)

- **Posting Feedback to GitHub directly from the form.** Rejected: Users'
  text can hold personal data and the repository is public.
- **An owned table with an Admin bypass of the row filter.** Rejected: the
  filter is deliberately without bypass; a bypass weakens every other
  resource.

## Accepted trade-offs

- Isolation of Feedback rests on explicit `user_id` filters in the handlers
  that serve a User's own Feedback, not on the central filter; the isolation
  tests must cover each such handler.
