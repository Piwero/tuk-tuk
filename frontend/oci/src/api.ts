import { browserTimeZone } from "./dates";

/** Empty means same-origin: in dev the Vite server proxies /api to the backend
 * (see vite.config.ts), and a deployment behind a single ingress needs no host
 * either. Set VITE_API_BASE_URL only when the API lives on another origin. */
const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "";

export interface TaskList {
  id: number;
  name: string;
  is_inbox: boolean;
  color: string | null;
  emoji: string | null;
  is_archived: boolean;
  folder_id: number | null;
  sort_order: number;
  view_mode: ViewMode;
}

export interface Folder {
  id: number;
  name: string;
  sort_order: number;
}

export type Priority = "none" | "low" | "medium" | "high";

/** How a List is displayed: flat or as a Kanban board of its Sections. */
export type ViewMode = "list" | "kanban";

export interface Tag {
  id: number;
  name: string;
  color: string | null;
}

export interface CheckItem {
  id: number;
  title: string;
  done: boolean;
  sort_order: number;
}

export interface Section {
  id: number;
  list_id: number;
  name: string;
  sort_order: number;
}

export interface Task {
  id: number;
  title: string;
  completed: boolean;
  /** When the task was last completed; orders the completed view, newest first. */
  completed_at: string | null;
  description: string;
  priority: Priority;
  list_id: number;
  section_id: number | null;
  sort_order: number;
  /** Schedule: UTC instants; all-day values are date-only semantics at T00:00:00Z. */
  start_date: string | null;
  due_date: string | null;
  is_all_day: boolean;
  /** IANA timezone the task was scheduled in (v1 writes the browser timezone). */
  time_zone: string | null;
  /** Reminder offsets from the task's date: signed ISO-8601 durations
   * (iCalendar TRIGGER convention: "PT0S" at time, "-PT30M" 30 min before).
   * Delivered only to an open tab of a User who opted in (ADR 0019). */
  reminders: string[];
  /** Recurrence: iCalendar RRULE content (e.g. "FREQ=WEEKLY;BYDAY=MO,TH"),
   * anchored at the due date. Completing a recurring task advances its dates
   * in place instead of completing it. */
  recurrence: string | null;
  /** Provenance of a Task converted from a Google Event (issue #111): the
   * calendar row id and Google's own event id it came from. Both null for
   * an ordinary Task. */
  source_google_calendar_id: number | null;
  source_google_event_id: string | null;
  /** The Key Result this Task's completion counts toward, if any (ADR 0012). */
  key_result_id: number | null;
  /** Planned work (#558): reserved work time, separate from start/due —
   * moving or removing it never changes the deadline. Null when unplanned;
   * optional so older payloads without the field still read as unplanned. */
  planned_work?: PlannedWorkRead | null;
  /** Duration estimate in minutes (#563), only for work planning; null
   * when the User gave none. Never inferred. */
  estimate_minutes?: number | null;
  check_items: CheckItem[];
  tags: Tag[];
  created_at: string;
}

/** A planned work block as written: a start instant, a positive duration,
 * the IANA timezone it was planned in, and an optional buffer after. Stays
 * within one local day of that timezone. */
export interface PlannedWork {
  start: string;
  duration_minutes: number;
  time_zone: string;
  buffer_minutes: number | null;
}

/** As read: plus its end instant (start + duration, elapsed). */
export interface PlannedWorkRead extends PlannedWork {
  end: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
    /** The envelope's machine-readable specifics, when it carries any
     * (a pause's conflicting Check-in dates, issue #559). */
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

const LOGIN_PATH = "/api/v1/auth/login";
const SETUP_PATH = "/api/v1/auth/setup";
const LOGOUT_PATH = "/api/v1/auth/logout";

/** The error code a 401 carried: `unauthorized` (no session, or one ended
 * elsewhere), `account_disabled`, or `setup_required` (ADR 0018). */
type UnauthorizedListener = (code: string) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Notified whenever any request other than login or setup comes back 401
 * — the session expired, was revoked, or its account was disabled. Lets the
 * auth gate hear about it from requests made deep in the component tree,
 * not just its own probe. Returns an unsubscribe function. */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // A multipart body needs the browser's own Content-Type (with its boundary).
  const headers: HeadersInit =
    init?.body instanceof FormData ? {} : { "Content-Type": "application/json" };
  const response = await fetch(`${BASE_URL}${path}`, { headers, ...init });
  if (!response.ok) {
    const body = (await response.json()) as ApiErrorBody;
    if (response.status === 401 && path !== LOGIN_PATH && path !== SETUP_PATH) {
      for (const listener of unauthorizedListeners) {
        listener(body.error.code);
      }
    }
    throw new ApiError(body.error.code, body.error.message, response.status, body.error.details);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/** The signed-in User's own account record (ADR 0018), including any
 * forced step still pending. */
export interface CurrentUser {
  id: number;
  username: string;
  /** Null only for the upgraded single user before they complete their
   * profile. */
  email: string | null;
  is_admin: boolean;
  /** A temporary password set by an admin is still to be replaced. */
  must_change_password: boolean;
  /** The upgraded single user is still to choose a username and email. */
  must_complete_profile: boolean;
  /** When the password was last set, ISO-8601 (#475): on creation, an
   * admin's temporary password, or the User's own change. Never null. */
  password_changed_at: string;
  /** Whether the User can sign in with a password at all (#586): false for
   * someone admitted by invitation who signs in with Google only. */
  has_password: boolean;
  /** The Google account the User signs in with, if any (#586). */
  google_email: string | null;
  /** Whether the User may send Feedback (ADR 0023): effective, so always
   * true for an Admin. */
  can_send_feedback: boolean;
}

/** Who this browser is signed in as — the gate's probe. Reachable while a
 * forced step is pending; rejects 401 with `setup_required`,
 * `unauthorized` or `account_disabled` otherwise. */
export function fetchCurrentUser(): Promise<CurrentUser> {
  return request("/api/v1/auth/me");
}

/** Changes the signed-in User's own username and/or email; only the fields
 * given change (#474). Rejects with `invalid_username` / `invalid_email`
 * (422) or `username_taken` / `email_taken` (409). */
export function updateProfile(fields: { username?: string; email?: string }): Promise<CurrentUser> {
  return request("/api/v1/auth/me", { method: "PATCH", body: JSON.stringify(fields) });
}

/** What a Feedback is about (ADR 0023). */
export type FeedbackKind = "bug" | "feature_request";

export interface NewFeedback {
  kind: FeedbackKind;
  description: string;
  /** What the app captured itself, not typed by the User. */
  context: {
    app_version: string;
    route: string;
    user_agent: string;
    viewport: { width: number; height: number };
    client_time: string;
  };
}

/** The most screenshots, and the largest, one Feedback takes (#615). */
export const MAX_SCREENSHOTS = 3;
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
export const SCREENSHOT_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Sends Feedback (#614), with screenshots (#615) as multipart. Rejects 403
 * `feedback_not_allowed` without access, 429 `feedback_rate_limited` after
 * 10 in a rolling 24 hours, and for screenshots 422 `too_many_screenshots` /
 * `screenshot_type_not_allowed` or 413 `screenshot_too_large`. */
export function sendFeedback(input: NewFeedback, screenshots: File[] = []): Promise<void> {
  if (screenshots.length === 0) {
    return request("/api/v1/feedback", { method: "POST", body: JSON.stringify(input) });
  }
  const form = new FormData();
  form.append("payload", JSON.stringify(input));
  for (const file of screenshots) form.append("screenshots", file, file.name);
  return request("/api/v1/feedback", { method: "POST", body: form });
}

/** An image attached to a Feedback. */
export interface FeedbackScreenshot {
  id: number;
  content_type: string;
  size: number;
  /** True once the 90-day retention purge deleted its bytes (#619). */
  expired: boolean;
}

/** Where a screenshot is served: only to the reporter and Admins. */
export function feedbackScreenshotUrl(feedbackId: number, screenshotId: number): string {
  return `${BASE_URL}/api/v1/feedback/${feedbackId}/screenshots/${screenshotId}`;
}

/** Where a Feedback stands (ADR 0023). */
export type FeedbackStatus = "new" | "posted" | "dismissed";

export interface FeedbackReporter {
  id: number;
  username: string;
}

/** One row of the Admin Feedback inbox (#620). */
export interface InboxFeedback {
  id: number;
  kind: FeedbackKind;
  status: FeedbackStatus;
  reporter: FeedbackReporter;
  created_at: string;
  preview: string;
  /** Why an Admin dismissed it, if they said (#616). */
  dismissal_reason: string | null;
  /** When it was dismissed or posted; null while New. */
  resolved_at: string | null;
  /** The GitHub Issue it was posted as (#617); null until Posted. */
  issue_number: number | null;
  issue_url: string | null;
}

/** An inbox item opened: the original description and the captured context. */
export interface InboxFeedbackDetail extends Omit<InboxFeedback, "preview"> {
  description: string;
  context: NewFeedback["context"];
  screenshots: FeedbackScreenshot[];
  /** Some screenshot was purged 90 days after Posted or Dismissed (#619). */
  screenshots_expired: boolean;
}

/** Every User's Feedback, newest first (Admin only; 403 `admin_required`). */
export function fetchFeedbackInbox(): Promise<{ items: InboxFeedback[] }> {
  return request("/api/v1/admin/feedback");
}

export function fetchFeedbackDetail(id: number): Promise<InboxFeedbackDetail> {
  return request(`/api/v1/admin/feedback/${id}`);
}

/** The Admin's draft of the future GitHub issue (#621), apart from the
 * original. `edited` is false while it is still derived from the original. */
export interface FeedbackDraft {
  title: string;
  body: string;
  kind: FeedbackKind;
  edited: boolean;
}

export function fetchFeedbackDraft(id: number): Promise<FeedbackDraft> {
  return request(`/api/v1/admin/feedback/${id}/draft`);
}

/** Saves the draft; the original never changes. Rejects 409
 * `feedback_locked` once the Feedback is Posted. */
export function saveFeedbackDraft(
  id: number,
  draft: Pick<FeedbackDraft, "title" | "body" | "kind">,
): Promise<FeedbackDraft> {
  return request(`/api/v1/admin/feedback/${id}/draft`, {
    method: "PUT",
    body: JSON.stringify(draft),
  });
}

/** Discards the edits and returns the draft derived from the original. */
export function resetFeedbackDraft(id: number): Promise<FeedbackDraft> {
  return request(`/api/v1/admin/feedback/${id}/draft`, { method: "DELETE" });
}

/** Rewrite with AI (#618): the clicking Admin's own Assistant provider
 * replaces the draft's title and body; the original never changes. Rejects
 * 409 `assistant_not_configured` / `feedback_locked`, 502 `assistant_failed`. */
export function rewriteFeedbackDraft(id: number): Promise<FeedbackDraft> {
  return request(`/api/v1/admin/feedback/${id}/rewrite`, { method: "POST" });
}

/** New -> Dismissed with an optional reason the reporter sees (#616). 409
 * `feedback_not_new` unless it is New. */
export function dismissFeedback(id: number, reason: string | null): Promise<InboxFeedbackDetail> {
  return request(`/api/v1/admin/feedback/${id}/dismiss`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

/** Dismissed -> New again (#616). 409 `feedback_not_dismissed` otherwise. */
export function reopenFeedback(id: number): Promise<InboxFeedbackDetail> {
  return request(`/api/v1/admin/feedback/${id}/reopen`, { method: "POST" });
}

/** One of the signed-in User's own items in My Feedback (#616). */
export interface MyFeedback {
  id: number;
  kind: FeedbackKind;
  status: FeedbackStatus;
  created_at: string;
  description: string;
  dismissal_reason: string | null;
  resolved_at: string | null;
  /** The GitHub Issue it was posted as (#617); null until Posted. */
  issue_number: number | null;
  issue_url: string | null;
  /** Its screenshots were purged after 90 days (#619). */
  screenshots_expired: boolean;
}

/** The caller's own Feedback, newest first; open even after access is revoked. */
export function fetchMyFeedback(): Promise<{ items: MyFeedback[] }> {
  return request("/api/v1/feedback");
}

/** Where an Admin posts Feedback (#617): `FEEDBACK_GITHUB_REPO`, null when
 * unset (the Post button is hidden), and whether this Admin holds a GitHub
 * Token for its owner. */
export interface FeedbackPosting {
  repository: string | null;
  has_token: boolean;
}

export function fetchFeedbackPosting(): Promise<FeedbackPosting> {
  return request("/api/v1/admin/feedback/posting");
}

/** Files the current draft as a GitHub Issue with the Admin's own token and
 * locks the Feedback as Posted (#617). Rejects with the server's message
 * (e.g. 403 `github_token_lacks_issues_write`). */
export function postFeedback(id: number): Promise<InboxFeedbackDetail> {
  return request(`/api/v1/admin/feedback/${id}/post`, { method: "POST" });
}

/** How much Feedback is still New: the Admin's badge. */
export function fetchNewFeedbackCount(): Promise<{ new: number }> {
  return request("/api/v1/admin/feedback/count");
}

/** What a token is for (#525): `api` authenticates against the API
 * itself; `mcp` only at the shared MCP server, which the API never accepts. */
export type ApiTokenKind = "api" | "mcp";

/** One of the signed-in User's API tokens (#413), as listed: never its value. */
export interface ApiToken {
  id: number;
  name: string;
  kind: ApiTokenKind;
  /** `tuk_pat_<user id>_` (`tuk_mcp_` for an MCP token) plus the first 8
   * hex characters of the secret. */
  prefix: string;
  created_at: string;
  /** Null until a client first uses it; moved at most every few minutes. */
  last_used_at: string | null;
}

/** A token just created: the only response that carries its value. */
export interface CreatedApiToken extends ApiToken {
  token: string;
}

/** The most tokens one read returns (the backend's page cap). */
const API_TOKENS_LIMIT = 200;

/** The signed-in User's live API tokens, newest first. */
export function fetchApiTokens(): Promise<Page<ApiToken>> {
  return request(`/api/v1/auth/me/tokens?limit=${API_TOKENS_LIMIT}`);
}

/** Creates a token for clients acting as the User. Its value is in this
 * response only. Rejects 422 `invalid_token_name` (1 to 100 characters). */
export function createApiToken(name: string, kind: ApiTokenKind = "api"): Promise<CreatedApiToken> {
  return request("/api/v1/auth/me/tokens", {
    method: "POST",
    body: JSON.stringify({ name, kind }),
  });
}

/** Revokes a token; it stops working at once. Rejects 404 `not_found` for
 * one that is unknown or already revoked. */
export function revokeApiToken(id: number): Promise<void> {
  return request(`/api/v1/auth/me/tokens/${id}`, { method: "DELETE" });
}

/** An account as the admin users API returns it (#412): account fields
 * only, never anything the account owns. */
export interface AdminUser {
  id: number;
  username: string;
  /** Null only for the upgraded single user before they complete their
   * profile. */
  email: string | null;
  is_admin: boolean;
  is_active: boolean;
  must_change_password: boolean;
  must_complete_profile: boolean;
  created_at: string;
  /** When the account was last served a signed-in request (#478), ISO-8601,
   * moved at most every few minutes; null if it never has been. */
  last_active_at: string | null;
  /** How the account signs in (#586): with a password, and/or with the
   * Google account shown by its email. */
  has_password: boolean;
  google_email: string | null;
  /** The Admin-controlled "Can send Feedback" flag itself (ADR 0023); an
   * Admin can send whatever it says. */
  can_send_feedback: boolean;
}

/** The most accounts one admin users read returns (the backend's cap). */
const ADMIN_USERS_LIMIT = 200;

/** Every account on the instance, ordered by id, for Settings › Users.
 * Admins only: rejects 403 `admin_required` for anyone else. */
export function fetchAdminUsers(): Promise<Page<AdminUser>> {
  return request(`/api/v1/admin/users?limit=${ADMIN_USERS_LIMIT}`);
}

export interface NewAdminUser {
  username: string;
  email: string;
  /** Generated in the browser; the person must replace it at first sign-in. */
  temp_password: string;
  is_admin: boolean;
}

/** Creates an account with a temporary password (#412, #479). Rejects with
 * `invalid_username` / `invalid_email` / `invalid_password` (422) or
 * `username_taken` / `email_taken` (409, one per response). */
export function createAdminUser(input: NewAdminUser): Promise<AdminUser> {
  return request("/api/v1/admin/users", { method: "POST", body: JSON.stringify(input) });
}

/** What an Admin may change on an account (#412); only the fields given
 * change. Permanent deletion uses its own email-confirmed endpoint. */
export interface AdminUserChange {
  is_active?: boolean;
  is_admin?: boolean;
  can_send_feedback?: boolean;
  /** An Admin's deliberate email reconciliation (#586). It never moves a
   * linked Google sign-in. */
  email?: string;
}

/** Disables / enables an account or changes its role. Disabling ends its
 * sessions at once. Rejects 409 `last_admin` when the change would leave
 * no active Admin (the acting Admin's own row included), 404 `not_found`. */
export function updateAdminUser(id: number, change: AdminUserChange): Promise<AdminUser> {
  return request(`/api/v1/admin/users/${id}`, {
    method: "PATCH",
    body: JSON.stringify(change),
  });
}

/** Permanently deletes an account and its data after email confirmation. */
export function deleteAdminUser(id: number, email: string): Promise<void> {
  return request(`/api/v1/admin/users/${id}`, {
    method: "DELETE",
    body: JSON.stringify({ email }),
  });
}

/** Gives an account a new temporary password, generated in the browser
 * (#412, #480). Ends every session of that account, the acting Admin's own
 * included, and forces a new password at next sign-in. Rejects 422
 * `invalid_password`, 404 `not_found`. */
export function resetAdminUserPassword(id: number, tempPassword: string): Promise<AdminUser> {
  return request(`/api/v1/admin/users/${id}/reset-password`, {
    method: "POST",
    body: JSON.stringify({ temp_password: tempPassword }),
  });
}

/** Removes an account's Google sign-in (#586), after the Admin verified out
 * of band that its owner lost that Google account. Ends its sessions; the
 * account and its data stay. Rejects 409 `google_not_linked`. */
export function unlinkAdminUserGoogle(id: number): Promise<AdminUser> {
  return request(`/api/v1/admin/users/${id}/google-identity`, { method: "DELETE" });
}

/** An invitation's lifecycle (#586): only a pending one can be accepted. */
export type InvitationStatus = "pending" | "accepted" | "canceled" | "expired";

/** What the app knows of emailing the link: never "delivered" — a mail
 * server taking a message is no receipt it reached an inbox. */
export type InvitationDelivery = "not_sent" | "sent" | "failed";

export interface Invitation {
  id: number;
  email: string;
  status: InvitationStatus;
  delivery: InvitationDelivery;
  /** Why the last delivery failed, safe to show. */
  delivery_error: string | null;
  sent_at: string | null;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  canceled_at: string | null;
  accepted_user_id: number | null;
}

/** Whether invitations can be accepted (Google sign-in is configured) and
 * emailed (SMTP is). */
export interface InvitationAvailability {
  google_sign_in: boolean;
  email_delivery: boolean;
}

const INVITATIONS_PATH = "/api/v1/admin/invitations";

export function fetchInvitations(): Promise<Page<Invitation>> {
  return request(`${INVITATIONS_PATH}?limit=200`);
}

export function fetchInvitationAvailability(): Promise<InvitationAvailability> {
  return request(`${INVITATIONS_PATH}/availability`);
}

/** Invites an email address and emails the link. Rejects 409
 * `email_taken`, `invitation_exists` or `google_sign_in_unavailable`, 422
 * `invalid_email`. A failed email still creates the invitation, with
 * `delivery` "failed". */
export function createInvitation(email: string): Promise<Invitation> {
  return request(INVITATIONS_PATH, { method: "POST", body: JSON.stringify({ email }) });
}

/** Emails a pending invitation's existing link again. */
export function retryInvitationDelivery(id: number): Promise<Invitation> {
  return request(`${INVITATIONS_PATH}/${id}/send`, { method: "POST" });
}

/** A new link valid for seven days, invalidating earlier ones, emailed. */
export function resendInvitation(id: number): Promise<Invitation> {
  return request(`${INVITATIONS_PATH}/${id}/resend`, { method: "POST" });
}

export function cancelInvitation(id: number): Promise<Invitation> {
  return request(`${INVITATIONS_PATH}/${id}/cancel`, { method: "POST" });
}

/** A pending invitation's link, to pass on another way. */
export function fetchInvitationLink(id: number): Promise<{ url: string }> {
  return request(`${INVITATIONS_PATH}/${id}/link`, { method: "POST" });
}

/** Sign-in methods offered besides a password (#586). */
export interface SignInProviders {
  google: boolean;
}

export function fetchSignInProviders(): Promise<SignInProviders> {
  return request("/api/v1/auth/providers");
}

/** Where the browser goes next: Google's consent screen. */
interface AuthorizationStart {
  authorization_url: string;
}

/** Starts signing in with Google; resolves to Google's URL, which the
 * caller navigates to. `next` is a path on this site to land on after. */
export function startGoogleSignIn(next?: string): Promise<string> {
  return request<AuthorizationStart>("/api/v1/auth/google/login", {
    method: "POST",
    body: JSON.stringify(next === undefined ? {} : { next }),
  }).then((start) => start.authorization_url);
}

/** What an invitation link is for. Rejects 404 for an unknown or replaced
 * link. */
export function lookupInvitation(
  token: string,
): Promise<{ email: string; status: InvitationStatus }> {
  return request("/api/v1/auth/invitations/lookup", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

/** Starts accepting an invitation with Google. Rejects 404 (unknown link)
 * or 409 `invitation_unavailable`. */
export function startInvitationSignIn(token: string): Promise<string> {
  return request<AuthorizationStart>("/api/v1/auth/google/invitation", {
    method: "POST",
    body: JSON.stringify({ token }),
  }).then((start) => start.authorization_url);
}

/** Accepts the invitation this browser verified with Google, as a new
 * User named `username`, and signs them in. Rejects 422
 * `invalid_username`, 409 `username_taken` / `invitation_unavailable` /
 * `identity_in_use`, 400 `acceptance_not_started`. */
export function acceptInvitation(username: string): Promise<void> {
  return request("/api/v1/auth/invitations/accept", {
    method: "POST",
    body: JSON.stringify({ username }),
  });
}

/** Starts linking Google to the signed-in account after confirming its
 * password. Rejects 400 `invalid_current_password`, 429
 * `too_many_attempts`, 409 `google_already_linked`. */
export function startGoogleLink(password: string, next: string): Promise<string> {
  return request<AuthorizationStart>("/api/v1/auth/google/link", {
    method: "POST",
    body: JSON.stringify({ password, next }),
  }).then((start) => start.authorization_url);
}

/** Signs in by username or email (either ignoring case) and sets the
 * session cookie. Rejects with `invalid_credentials` (an unknown login and
 * a wrong password alike), `too_many_attempts`, or `account_disabled`. */
export function login(loginName: string, password: string): Promise<void> {
  return request(LOGIN_PATH, {
    method: "POST",
    body: JSON.stringify({ login: loginName, password }),
  });
}

export interface SetupInput {
  username: string;
  email: string;
  password: string;
}

/** Creates the first Admin on a fresh instance and signs them in —
 * reachable only while no User exists (a 404 `not_found` once one does). */
export function setup(input: SetupInput): Promise<void> {
  return request(SETUP_PATH, { method: "POST", body: JSON.stringify(input) });
}

/** What completing a forced step sends: always a new password, plus the
 * username and email when the step is a profile to complete. */
export interface CompleteStepInput {
  newPassword: string;
  username?: string;
  email?: string;
}

/** Completes the pending forced step (ADR 0018) and re-issues this
 * session's cookie; re-read the account record afterwards, since only the
 * server's answer clears the step. Rejects 422 `invalid_password`,
 * `password_unchanged` (the new password equals the current one) or
 * `profile_required`, 409 `username_taken` / `email_taken`, or 409
 * `no_pending_step`. */
export function completeStep({ newPassword, username, email }: CompleteStepInput): Promise<void> {
  return request("/api/v1/auth/complete", {
    method: "POST",
    body: JSON.stringify({ new_password: newPassword, username, email }),
  });
}

/** Clears the session cookie server-side. The cookie is httpOnly, so this is
 * the only way to end a session — client-side code can't delete it itself. */
export function logout(): Promise<void> {
  return request(LOGOUT_PATH, { method: "POST" });
}

/** Changes the signed-in User's password and bumps their session epoch
 * server-side (ADR 0018), which ends their sessions on every other device. The response
 * re-issues a fresh cookie for this device, so the caller stays logged in —
 * nothing else to do here on success. A wrong current password rejects with
 * `invalid_current_password` at 400, not 401, so it isn't mistaken for a
 * lapsed session by the global onUnauthorized listener. */
export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return request("/api/v1/auth/password", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
}

/** Whether Assist (ADR 0005, as amended) is available: switched on, and the
 * Assistant's provider is configured and reachable. Polled on load and on
 * window refocus; `available: false` — switched off, no Assistant
 * provider, or an unreachable one all collapse to this same value — means
 * no AI affordance renders anywhere, and Quick-Add behaves exactly as it
 * does without Assist. */
export interface AssistStatus {
  available: boolean;
}

export function fetchAssistStatus(): Promise<AssistStatus> {
  return request("/api/v1/assist/status");
}

/** Assisted Capture's proposed draft (ADR 0005; issue #43): the residual
 * title plus a resolved date, or a fallback draft with `due_date: null`
 * when nothing could be extracted — same shape either way, so the caller
 * never has to branch on which happened. `time_zone` is set only alongside
 * a non-null `due_date`. */
export interface AssistCaptureDraft {
  title: string;
  due_date: string | null;
  is_all_day: boolean;
  time_zone: string | null;
  /** RRULE content and reminder offsets resolved from recurrence/reminder
   * phrases (issue #44) — same wire conventions as Task.recurrence and
   * Task.reminders. Both are only ever set alongside a non-null due_date;
   * a dateless draft can't recur or hold reminders. */
  recurrence: string | null;
  reminders: string[];
  /** A matched existing List name, matched existing Tag names, and a
   * resolved Priority level (issue #45) — none require a non-null
   * due_date, since filing a Task is independent of scheduling it. Always
   * one of the `list_names`/`tag_names` candidates the request sent, never
   * an invented name. */
  list_name: string | null;
  tag_names: string[];
  priority: Priority | null;
}

/** One parse of free text into a proposed Task draft. `local_date` (the
 * caller's own YYYY-MM-DD day) and `time_zone` (IANA key) are what a
 * relative phrase like "tomorrow" resolves against — resolution itself
 * happens server-side, in code, never in the model. `list_names`/
 * `tag_names` are the caller's existing List/Tag names (issue #45) — the
 * only legal values a returned `list_name`/`tag_names` match can name. */
export function parseAssistCapture(
  input: {
    text: string;
    local_date: string;
    time_zone: string;
    list_names: string[];
    tag_names: string[];
  },
  signal?: AbortSignal,
): Promise<AssistCaptureDraft> {
  return request("/api/v1/assist/parse-capture", {
    method: "POST",
    body: JSON.stringify(input),
    signal,
  });
}

/** Assist's one setting (ADR 0005, as amended): whether it's switched on.
 * It has no provider or model of its own — it uses the Assistant's. */
export interface AssistConfig {
  enabled: boolean;
}

export function fetchAssistConfig(): Promise<AssistConfig> {
  return request("/api/v1/assist/config");
}

export function saveAssistConfig(config: AssistConfig): Promise<AssistConfig> {
  return request("/api/v1/assist/config", { method: "PUT", body: JSON.stringify(config) });
}

/** Whether the Assistant (ADR 0009) is available: the configured provider
 * is reachable and authenticated. Polled on load and on window refocus;
 * `available: false` — unset settings, an unreachable provider, or a bad
 * API key all collapse to this same value — means no Assistant affordance
 * renders anywhere. Assist's own status (AssistStatus above) also depends on this provider. */
export interface AssistantStatus {
  available: boolean;
}

export function fetchAssistantStatus(): Promise<AssistantStatus> {
  return request("/api/v1/assistant/status");
}

/** The Assistant's provider config Settings reads/writes (ADR 0009). Unlike
 * AssistConfig, the API key is a credential — write-only, so only whether
 * one is stored round-trips, never its value, exactly as GoogleStatus's
 * client secret. */
export interface AssistantConfig {
  base_url: string | null;
  model: string | null;
  api_key_set: boolean;
  planning_preferences: string | null;
}

export function fetchAssistantConfig(): Promise<AssistantConfig> {
  return request("/api/v1/assistant/config");
}

export function suggestCheckItems(
  taskId: number,
  count: number,
  instruction: string,
  signal: AbortSignal,
): Promise<{
  message: string;
  suggestions: Extract<AssistantSuggestion, { type: "add_check_items" }>[];
}> {
  return request("/api/v1/assistant/check-item-suggestions", {
    method: "POST",
    body: JSON.stringify({ task_id: taskId, count, instruction }),
    signal,
  });
}

/** Saves whichever fields are passed; an omitted field is left unchanged
 * server-side. `apiKey` is omitted (not sent empty) to keep whatever is
 * already stored — the same write-only convention as
 * `saveGoogleCredentials`'s `clientSecret`. */
export function saveAssistantConfig(
  fields: Partial<{
    baseUrl: string;
    model: string;
    apiKey: string;
    planningPreferences: string;
  }>,
): Promise<AssistantConfig> {
  const body: {
    base_url?: string;
    model?: string;
    api_key?: string;
    planning_preferences?: string;
  } = {};
  if (fields.baseUrl !== undefined) {
    body.base_url = fields.baseUrl;
  }
  if (fields.model !== undefined) {
    body.model = fields.model;
  }
  if (fields.apiKey !== undefined) {
    body.api_key = fields.apiKey;
  }
  if (fields.planningPreferences !== undefined) {
    body.planning_preferences = fields.planningPreferences;
  }
  return request("/api/v1/assistant/config", { method: "PUT", body: JSON.stringify(body) });
}

/** Clears every field, returning the Assistant to the same unconfigured,
 * invisible state as a fresh deployment. */
export function removeAssistantConfig(): Promise<void> {
  return request("/api/v1/assistant/config", { method: "DELETE" });
}

/** The Voice Assistant's LiveKit config (ADR 0015; issue #366). The API
 * secret is write-only — only whether one is stored round-trips, exactly as
 * AssistantConfig's key. `configured` is the backend's own verdict that all
 * three are set, which gates every voice affordance. */
export interface VoiceConfig {
  livekit_url: string | null;
  livekit_api_key: string | null;
  livekit_api_secret_set: boolean;
  configured: boolean;
}

export function fetchVoiceConfig(): Promise<VoiceConfig> {
  return request("/api/v1/voice/config");
}

/** Saves whichever fields are passed; an omitted field is left unchanged
 * server-side (null/empty is rejected, so callers omit rather than blank).
 * The first save must include `apiSecret`. */
export function saveVoiceConfig(
  fields: Partial<{ url: string; apiKey: string; apiSecret: string }>,
): Promise<VoiceConfig> {
  const body: { livekit_url?: string; livekit_api_key?: string; livekit_api_secret?: string } = {};
  if (fields.url !== undefined) {
    body.livekit_url = fields.url;
  }
  if (fields.apiKey !== undefined) {
    body.livekit_api_key = fields.apiKey;
  }
  if (fields.apiSecret !== undefined) {
    body.livekit_api_secret = fields.apiSecret;
  }
  return request("/api/v1/voice/config", { method: "PUT", body: JSON.stringify(body) });
}

/** Clears all three fields, returning the Voice Assistant to the same
 * unconfigured, invisible state as a fresh deployment. */
export function removeVoiceConfig(): Promise<void> {
  return request("/api/v1/voice/config", { method: "DELETE" });
}

export interface VoiceSessionCredentials {
  url: string;
  token: string;
  room: string;
}

export function postVoiceSession(): Promise<VoiceSessionCredentials> {
  return request("/api/v1/voice/session", { method: "POST" });
}

/** One turn of the Assistant's chat transcript (ADR 0009). The whole
 * transcript is held client-side and posted in full each turn — nothing
 * about the conversation is persisted server-side. */
export interface AssistantChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** The Assistant's write vocabulary (ADR 0009, issue #187): the only
 * shapes a Suggestion can take. Every field a given `type` doesn't use is
 * simply absent — this mirrors the backend's discriminated union, not its
 * wire schema (which sends every field on every suggestion). */
export type AssistantSuggestion =
  | {
      type: "create_task";
      title: string;
      list_name: string | null;
      tag_names: string[];
      priority: Priority;
      start_date: string | null;
      due_date: string | null;
      is_all_day: boolean;
      time_zone: string | null;
    }
  | {
      type: "schedule_task" | "reschedule_task";
      task_id: number;
      start_date: string | null;
      due_date: string | null;
      is_all_day: boolean;
      time_zone: string | null;
    }
  | { type: "complete_task"; task_id: number }
  | { type: "set_priority"; task_id: number; priority: Priority }
  | { type: "set_list"; task_id: number; list_name: string }
  | { type: "add_tags"; task_id: number; tag_names: string[] }
  | { type: "add_check_items"; task_id: number; check_item_titles: string[] };

/** One chat turn's response: prose plus zero or more validated
 * Suggestions, and how many the backend discarded (malformed, or naming
 * something outside the snapshot) before they ever reached here. */
export interface AssistantChatTurn {
  message: string;
  suggestions: AssistantSuggestion[];
  discarded_count: number;
}

/** Posts the whole transcript (including the just-typed turn) plus the
 * caller's own day/timezone, which is what a relative phrase like "this
 * afternoon" resolves against server-side. Never rejects on a provider
 * failure or timeout — those degrade to an apologetic `message` with no
 * Suggestions (ADR 0009) — only a genuine network failure throws. */
export function postAssistantChat(input: {
  transcript: AssistantChatMessage[];
  local_date: string;
  time_zone: string;
}): Promise<AssistantChatTurn> {
  return request("/api/v1/assistant/chat", { method: "POST", body: JSON.stringify(input) });
}

export interface GoogleStatus {
  configured: boolean;
  /** The instance's shared Google client is set up (#586): Calendar can be
   * connected without any Google Cloud setup of the User's own. */
  shared_client: boolean;
  /** The client ID isn't sensitive — Settings shows it back for editing. */
  client_id: string | null;
  /** Whether a client secret is stored; the value itself never round-trips. */
  client_secret_set: boolean;
}

/** Whether the Google Calendar integration is configured server-side (the
 * two settings present) — the client secret's value never included. Settings
 * asks this once to decide whether to show the account-connect UI; when
 * `configured` is false, no Google wording appears anywhere else in the app. */
export function fetchGoogleStatus(): Promise<GoogleStatus> {
  return request("/api/v1/google/status");
}

/** Saves the Google OAuth client credentials (issue #117). Omitting
 * `clientSecret` keeps whatever is already stored — the credentials form's
 * secret field is write-only and shows a masked placeholder, not the real
 * value, so there's nothing to resubmit unless the operator chose to
 * overwrite it. Every connected account is flipped to "needs_reconnect" by
 * the backend as part of this call, since a refresh token is only valid for
 * the OAuth client that minted it. */
export function saveGoogleCredentials(
  clientId: string,
  clientSecret: string | null,
): Promise<GoogleStatus> {
  // The key itself is left out, not sent as null, when keeping the stored
  // secret — the backend's GoogleCredentialsUpdate treats "absent" as the
  // sentinel for "unchanged", matching the PATCH convention this app uses
  // for every other partial-update field.
  const body: { client_id: string; client_secret?: string } = { client_id: clientId };
  if (clientSecret !== null) {
    body.client_secret = clientSecret;
  }
  return request("/api/v1/google/credentials", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

/** Removes the Google integration entirely: clears the stored credentials
 * and disconnects every account, returning to the same "unconfigured,
 * invisible" state as a fresh deployment. */
export function removeGoogleIntegration(): Promise<void> {
  return request("/api/v1/google/credentials", { method: "DELETE" });
}

export interface GoogleAccount {
  id: number;
  google_account_id: string;
  email: string;
  connection_state: string;
  created_at: string;
}

export function fetchGoogleAccounts(): Promise<GoogleAccount[]> {
  return request("/api/v1/google/accounts");
}

export function disconnectGoogleAccount(accountId: number): Promise<void> {
  return request(`/api/v1/google/accounts/${accountId}`, { method: "DELETE" });
}

export type GitHubOwnerKind = "user" | "organization";

/** Whether GitHub still accepts a GitHub Token (#584). */
export type GitHubConnectionState = "connected" | "needs_reconnect";

/** A GitHub Token (#578): a fine-grained personal access token, listed by
 * the GitHub owner it grants access to. Its value is write-only: no
 * response ever carries it. The owner is null until GitHub can tell it: a
 * token an organisation hasn't yet allowed or approved reads nothing, so
 * GitHub can't say whose it is (ADR 0020). */
export interface GitHubToken {
  id: number;
  owner_login: string | null;
  owner_kind: GitHubOwnerKind | null;
  expires_at: string | null;
  /** Expires within 7 days, or already has (#584). */
  expires_soon: boolean;
  connection_state: GitHubConnectionState;
  created_at: string;
}

export function fetchGitHubTokens(): Promise<GitHubToken[]> {
  return request("/api/v1/github/tokens");
}

export function createGitHubToken(token: string): Promise<GitHubToken> {
  return request("/api/v1/github/tokens", { method: "POST", body: JSON.stringify({ token }) });
}

/** Reconnect (#584): replaces the token of an existing GitHub Token with
 * a replacement for the same owner, keeping its Watched Repositories. */
export function reconnectGitHubToken(tokenId: number, token: string): Promise<GitHubToken> {
  return request(`/api/v1/github/tokens/${tokenId}`, {
    method: "PATCH",
    body: JSON.stringify({ token }),
  });
}

export function deleteGitHubToken(tokenId: number): Promise<void> {
  return request(`/api/v1/github/tokens/${tokenId}`, { method: "DELETE" });
}

/** One repository the Watched Repositories picker offers (#581): readable
 * through `github_token_id`, and already watched when
 * `watched_repository_id` is set. Offered once even when several GitHub
 * Tokens can read it. */
export interface AccessibleRepository {
  github_repo_id: number;
  full_name: string;
  private: boolean;
  github_token_id: number;
  watched_repository_id: number | null;
}

/** How one GitHub Token fared in the picker. A token GitHub accepted that
 * reads no repositories usually belongs to an organisation that has not
 * allowed or approved fine-grained tokens yet. */
export interface RepositoryPickerToken {
  id: number;
  owner_login: string | null;
  status: "ok" | "unavailable" | "needs_reconnect";
  repository_count: number;
}

export interface RepositoryPicker {
  repositories: AccessibleRepository[];
  tokens: RepositoryPickerToken[];
}

/** A Watched Repository (#581), read through the GitHub Token it was
 * picked with. */
export interface WatchedRepository {
  id: number;
  github_token_id: number;
  github_repo_id: number;
  full_name: string;
  private: boolean;
  created_at: string;
}

export function fetchRepositoryPicker(): Promise<RepositoryPicker> {
  return request("/api/v1/github/repositories");
}

export function fetchWatchedRepositories(): Promise<WatchedRepository[]> {
  return request("/api/v1/github/watched-repositories");
}

export function watchRepository(
  githubTokenId: number,
  githubRepoId: number,
): Promise<WatchedRepository> {
  return request("/api/v1/github/watched-repositories", {
    method: "POST",
    body: JSON.stringify({ github_token_id: githubTokenId, github_repo_id: githubRepoId }),
  });
}

export function unwatchRepository(watchedRepositoryId: number): Promise<void> {
  return request(`/api/v1/github/watched-repositories/${watchedRepositoryId}`, {
    method: "DELETE",
  });
}

/** A Pull Request's relationship to the User (#579), worked out by the
 * backend: a review requested from them outranks having written it. */
export type PullRequestRelationship = "review_requested" | "mine" | "other";

/** One open Pull Request in the GitHub view (#579). Read live from GitHub
 * and never stored. `author` is null for a deleted GitHub account. */
export interface GitHubPullRequest {
  watched_repository_id: number;
  /** `owner/name`. */
  repository: string;
  number: number;
  title: string;
  url: string;
  author: string | null;
  author_is_bot: boolean;
  created_at: string;
  updated_at: string;
  labels: { name: string; color: string }[];
  is_draft: boolean;
  review_decision: "approved" | "changes_requested" | "pending";
  /** Null when the repository runs no checks. */
  ci_status: "pass" | "fail" | "pending" | null;
  relationship: PullRequestRelationship;
}

/** How much of one Watched Repository a GitHub view read shows: at most
 * 100 items, with `overflow_count` more at `overflow_url` on GitHub. */
export interface GitHubRepositoryRead {
  watched_repository_id: number;
  full_name: string;
  total_count: number;
  overflow_count: number;
  overflow_url: string;
}

/** How one GitHub Token fared in a GitHub view read. `stale`: GitHub
 * couldn't be reached, so its items are its last result from under 10
 * minutes ago (#583). */
export interface GitHubTokenReadStatus {
  id: number;
  owner_login: string | null;
  status: "ok" | "stale" | "unavailable" | "needs_reconnect";
  expires_at: string | null;
  /** Expires within 7 days, or already has (#584). */
  expires_soon: boolean;
}

/** A GitHub view read (#579, #582): the items in the backend's order, how
 * much of each Watched Repository they cover, and how each GitHub Token
 * fared. */
export interface GitHubViewRead<Item> {
  items: Item[];
  repositories: GitHubRepositoryRead[];
  tokens: GitHubTokenReadStatus[];
  /** When the oldest items shown were fetched from GitHub (#583). */
  fetched_at: string;
  /** Some token's items are a stale result: GitHub couldn't be reached. */
  stale: boolean;
}

/** Open Pull Requests, grouped by relationship and most recently updated
 * first within each group. */
export type GitHubPullRequestsRead = GitHubViewRead<GitHubPullRequest>;

/** Which Watched Repositories a GitHub view read covers, every one or
 * only Repository View `viewId`'s (#580), and how it treats the backend's
 * one-minute cache (#583): `refresh` reads from GitHub now, bypassing and
 * replacing it. */
export interface GitHubReadOptions {
  viewId?: number;
  refresh?: boolean;
}

function githubReadQuery({ viewId, refresh = false }: GitHubReadOptions): string {
  const query = new URLSearchParams();
  if (viewId !== undefined) query.set("view", String(viewId));
  if (refresh) query.set("refresh", "true");
  const text = query.toString();
  return text === "" ? "" : `?${text}`;
}

/** The open Pull Requests of every Watched Repository, or of one
 * Repository View's. */
export function fetchGitHubPullRequests(
  options: GitHubReadOptions = {},
): Promise<GitHubPullRequestsRead> {
  return request(`/api/v1/github/pull-requests${githubReadQuery(options)}`);
}

/** One open GitHub Issue in the GitHub view (#582) — never a Pull
 * Request. Read live from GitHub and never stored. `author` is null for a
 * deleted GitHub account. */
export interface GitHubIssue {
  watched_repository_id: number;
  /** `owner/name`. */
  repository: string;
  number: number;
  title: string;
  url: string;
  author: string | null;
  author_is_bot: boolean;
  /** GitHub logins. */
  assignees: string[];
  created_at: string;
  updated_at: string;
  labels: { name: string; color: string }[];
  comment_count: number;
}

/** Open GitHub Issues, most recently updated first. */
export type GitHubIssuesRead = GitHubViewRead<GitHubIssue>;

/** The open GitHub Issues of every Watched Repository, or of one
 * Repository View's. */
export function fetchGitHubIssues(options: GitHubReadOptions = {}): Promise<GitHubIssuesRead> {
  return request(`/api/v1/github/issues${githubReadQuery(options)}`);
}

/** A Repository View (#580): a named subset of the User's Watched
 * Repositories, listed under GitHub in the sidebar by `sort_order`, with
 * its saved filters and active tab. */
export interface RepositoryView extends RepositoryViewSavedOptions {
  id: number;
  name: string;
  sort_order: number;
  watched_repository_ids: number[];
}

/** The GitHub view's tabs: Pull Requests (#579) and GitHub Issues (#582). */
export type GitHubTab = "pull_requests" | "issues";

/** What a Repository View remembers of how it was left (#580, #585): its
 * author, label and assignee filters, hide drafts, hide bots and the
 * active tab. */
export interface RepositoryViewSavedOptions {
  author: string | null;
  label: string | null;
  assignee: string | null;
  hide_drafts: boolean;
  hide_bots: boolean;
  active_tab: GitHubTab;
}

export type RepositoryViewChanges = Partial<Omit<RepositoryView, "id">>;

/** The User's Repository Views in sidebar order. */
export function fetchRepositoryViews(): Promise<RepositoryView[]> {
  return request("/api/v1/github/views");
}

export function createRepositoryView(
  name: string,
  watchedRepositoryIds: number[],
): Promise<RepositoryView> {
  return request("/api/v1/github/views", {
    method: "POST",
    body: JSON.stringify({ name, watched_repository_ids: watchedRepositoryIds }),
  });
}

export function updateRepositoryView(
  viewId: number,
  changes: RepositoryViewChanges,
): Promise<RepositoryView> {
  return request(`/api/v1/github/views/${viewId}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export function deleteRepositoryView(viewId: number): Promise<void> {
  return request(`/api/v1/github/views/${viewId}`, { method: "DELETE" });
}

export interface GoogleCalendar {
  id: number;
  google_calendar_id: string;
  summary: string;
  color: string;
  enabled: boolean;
}

/** Lists an account's calendars, seeding them from Google's own
 * per-calendar selection flag the first time this is called for the
 * account. */
export function fetchGoogleCalendars(accountId: number): Promise<GoogleCalendar[]> {
  return request(`/api/v1/google/accounts/${accountId}/calendars`);
}

/** Re-reads the account's calendar list from Google, picking up calendars
 * created since connecting while preserving the visibility and colour
 * already chosen for calendars that still exist. */
export function refreshGoogleCalendars(accountId: number): Promise<GoogleCalendar[]> {
  return request(`/api/v1/google/accounts/${accountId}/calendars/refresh`, { method: "POST" });
}

export interface GoogleCalendarUpdateInput {
  enabled?: boolean;
  color?: string;
}

/** A purely local write: never changes anything in Google. */
export function updateGoogleCalendar(
  accountId: number,
  calendarId: number,
  input: GoogleCalendarUpdateInput,
): Promise<GoogleCalendar> {
  return request(`/api/v1/google/accounts/${accountId}/calendars/${calendarId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** The URL a "Connect" button navigates the whole page to (not a fetch —
 * the consent flow is a full browser round trip through Google). The
 * backend performs the redirect, handles Google's callback, and sends the
 * browser back here; the client secret never reaches this code. */
export function googleConnectUrl(): string {
  return `${BASE_URL}/api/v1/google/connect`;
}

export function fetchLists(): Promise<Page<TaskList>> {
  return request("/api/v1/lists");
}

export interface ListCreateInput {
  name: string;
  color?: string;
  emoji?: string;
}

export function createList(input: ListCreateInput): Promise<TaskList> {
  return request("/api/v1/lists", { method: "POST", body: JSON.stringify(input) });
}

/** Absent fields stay unchanged; null clears color/emoji or moves the List out of its Folder. */
export interface ListPatch {
  name?: string;
  color?: string | null;
  emoji?: string | null;
  is_archived?: boolean;
  folder_id?: number | null;
  sort_order?: number;
  view_mode?: ViewMode;
}

export function updateList(listId: number, patch: ListPatch): Promise<TaskList> {
  return request(`/api/v1/lists/${listId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteList(listId: number): Promise<void> {
  return request(`/api/v1/lists/${listId}`, { method: "DELETE" });
}

export function fetchFolders(): Promise<Page<Folder>> {
  return request("/api/v1/folders");
}

export function createFolder(name: string): Promise<Folder> {
  return request("/api/v1/folders", { method: "POST", body: JSON.stringify({ name }) });
}

/** Absent fields stay unchanged; explicit null is rejected by the API. */
export interface FolderPatch {
  name?: string;
  sort_order?: number;
}

export function updateFolder(folderId: number, patch: FolderPatch): Promise<Folder> {
  return request(`/api/v1/folders/${folderId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteFolder(folderId: number): Promise<void> {
  return request(`/api/v1/folders/${folderId}`, { method: "DELETE" });
}

export function fetchTask(taskId: number): Promise<Task> {
  return request(`/api/v1/tasks/${taskId}`);
}

export function fetchTasks(listId: number, limit?: number): Promise<Page<Task>> {
  const limitParam = limit === undefined ? "" : `&limit=${limit}`;
  return request(`/api/v1/tasks?list_id=${listId}${limitParam}`);
}

export function fetchTasksByTag(tagId: number): Promise<Page<Task>> {
  return request(`/api/v1/tasks?tag_id=${tagId}`);
}

/** What a Key Result's count is made of — so the number can be checked
 * rather than trusted (ADR 0012). */
export function fetchTasksByKeyResult(keyResultId: number): Promise<Page<Task>> {
  return request(`/api/v1/tasks?key_result_id=${keyResultId}`);
}

/** The built-in Smart Lists — computed queries, never storage. */
export type SmartView = "today" | "next7" | "all";

/** Display names of the built-in Smart Lists, in sidebar order. */
export const SMART_LABELS: Record<SmartView, string> = {
  today: "Today",
  next7: "Next 7 Days",
  all: "All",
};

/** List / Tag / Priority narrowing, shared by every view that offers it
 * (Search adds a Status field of its own on top — see `SearchFilters`). */
export interface ListTagPriorityFilters {
  listId: number | null;
  tagId: number | null;
  priority: Priority | null;
}

/** Sets `list_id`/`tag_id`/`priority` on `params` for each non-null filter. */
function appendListTagPriorityParams(
  params: URLSearchParams,
  filters: ListTagPriorityFilters,
): void {
  if (filters.listId !== null) {
    params.set("list_id", String(filters.listId));
  }
  if (filters.tagId !== null) {
    params.set("tag_id", String(filters.tagId));
  }
  if (filters.priority !== null) {
    params.set("priority", filters.priority);
  }
}

/** The filters every Smart List narrows by. No status field: `view` already forces open
 * tasks only, and Completed has its own toggle. */
export type AllFilters = ListTagPriorityFilters;

/** `today` is the caller's local day (YYYY-MM-DD); Smart Lists are open tasks
 * only. `filters` narrows further, the same way in every Smart List. */
export function fetchSmartTasks(
  view: SmartView,
  today: string,
  filters: AllFilters,
): Promise<Page<Task>> {
  const params = new URLSearchParams({ view, today });
  appendListTagPriorityParams(params, filters);
  return request(`/api/v1/tasks?${params.toString()}`);
}

/** The completed view: per List, or across all Lists when listId is null. */
export function fetchCompletedTasks(listId: number | null): Promise<Page<Task>> {
  const scope = listId === null ? "" : `&list_id=${listId}`;
  return request(`/api/v1/tasks?completed=true${scope}`);
}

/** "Clear completed" (the Completed view's bulk action): permanently
 * deletes every completed Task, per List or across all Lists. */
export function deleteCompletedTasks(listId: number | null): Promise<void> {
  const scope = listId === null ? "" : `&list_id=${listId}`;
  return request(`/api/v1/tasks?completed=true${scope}`, { method: "DELETE" });
}

/** A Completed Occurrence — the history record one completion of a recurring
 * Task writes. The title and List are the owning task's current ones. */
export interface CompletedOccurrence {
  id: number;
  task_id: number;
  title: string;
  list_id: number;
  completed_at: string;
  /** The occurrence the user completed: the task's date before it advanced. */
  due_date: string;
  is_all_day: boolean;
}

/** Completed Occurrences, newest first: per List, or across all Lists. */
export function fetchCompletedOccurrences(
  listId: number | null,
): Promise<Page<CompletedOccurrence>> {
  const scope = listId === null ? "" : `?list_id=${listId}`;
  return request(`/api/v1/completed-occurrences${scope}`);
}

export function fetchSections(listId: number): Promise<Page<Section>> {
  return request(`/api/v1/sections?list_id=${listId}`);
}

export function createSection(listId: number, name: string): Promise<Section> {
  return request("/api/v1/sections", {
    method: "POST",
    body: JSON.stringify({ list_id: listId, name }),
  });
}

/** Absent fields stay unchanged; explicit null is rejected by the API. */
export interface SectionPatch {
  name?: string;
  sort_order?: number;
}

export function updateSection(sectionId: number, patch: SectionPatch): Promise<Section> {
  return request(`/api/v1/sections/${sectionId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteSection(sectionId: number): Promise<void> {
  return request(`/api/v1/sections/${sectionId}`, { method: "DELETE" });
}

export function fetchTags(): Promise<Page<Tag>> {
  return request("/api/v1/tags");
}

export interface TagCreateInput {
  name: string;
  color?: string;
}

export function createTag(input: TagCreateInput): Promise<Tag> {
  return request("/api/v1/tags", { method: "POST", body: JSON.stringify(input) });
}

/** Absent fields stay unchanged; explicit null clears color. */
export interface TagPatch {
  name?: string;
  color?: string | null;
}

export function updateTag(tagId: number, patch: TagPatch): Promise<Tag> {
  return request(`/api/v1/tags/${tagId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteTag(tagId: number): Promise<void> {
  return request(`/api/v1/tags/${tagId}`, { method: "DELETE" });
}

export interface BrainDumpDraft {
  type: "create_task";
  title: string;
  list_name: null;
  tag_names: string[];
  priority: Priority;
  start_date: string | null;
  due_date: string | null;
  is_all_day: boolean;
  time_zone: string | null;
}

export interface BrainDumpTurn {
  message: string;
  suggestions: BrainDumpDraft[];
  discarded_count: number;
}

export function postBrainDump(text: string): Promise<BrainDumpTurn> {
  return request("/api/v1/assistant/brain-dump", {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export interface TaskCreateInput {
  title: string;
  description?: string;
  list_id?: number;
  section_id?: number;
  priority?: Priority;
  tag_ids?: number[];
  /** Schedule fields follow the same wire conventions as TaskPatch. */
  start_date?: string;
  due_date?: string;
  is_all_day?: boolean;
  time_zone?: string;
  reminders?: string[];
  recurrence?: string;
  /** Set only when creating a Task by converting an Event (issue #111). */
  source_google_calendar_id?: number;
  source_google_event_id?: string;
  /** The Key Result this Task's completion should count toward, if any. */
  key_result_id?: number;
}

export function createTask(input: TaskCreateInput): Promise<Task> {
  return request("/api/v1/tasks", { method: "POST", body: JSON.stringify(input) });
}

export function createTaskIdempotently(input: TaskCreateInput, requestId: string): Promise<Task> {
  return request("/api/v1/tasks", {
    method: "POST",
    body: JSON.stringify({ ...input, create_request_id: requestId }),
  });
}

/** Tasks whose scheduled days intersect the inclusive [start, end] day window
 * — the calendar's query (open tasks only; the window shows plans, not history). */
export function fetchCalendarTasks(rangeStart: string, rangeEnd: string): Promise<Page<Task>> {
  return request(
    `/api/v1/tasks?range_start=${rangeStart}&range_end=${rangeEnd}&completed=false&limit=200`,
  );
}

/** One person on an Event — an attendee, or its organiser (issue #110).
 * `display_name` is Google's optional friendly name; render `email` when
 * it's absent. */
export interface EventAttendee {
  email: string;
  display_name: string | null;
}

/** A read-only Google Calendar Event (issue #107): fetched live for the
 * visible window, never stored. Unlike a Task, an Event has no timezone of
 * its own on the wire — it always renders at its true hour in the
 * *viewer's* timezone, deliberately asymmetric with a Task's own stored
 * timezone (see the Entry glossary entry).
 *
 * `location`, `description`, `attendees`, `organizer`, `html_link`,
 * `account_email` and `calendar_summary` (issue #110) exist only for the
 * read-only Event detail popover — nothing else in tuk-tuk reads them. */
export interface Event {
  id: string;
  title: string;
  start_date: string;
  due_date: string;
  is_all_day: boolean;
  color: string;
  location: string | null;
  description: string | null;
  attendees: EventAttendee[];
  organizer: EventAttendee | null;
  html_link: string;
  account_email: string;
  calendar_summary: string;
  /** The local calendar row id and Google's own event id (issue #111):
   * what "Convert to task" sends back as the Task's provenance. */
  calendar_id: number;
  google_event_id: string;
}

/** One connected Google Account whose Events couldn't be read this time
 * (issue #109). `kind` tells apart a retry-safe failure ("transient": a
 * network hiccup, a server error, rate limiting — the account stays
 * connected) from one that never can succeed on its own ("terminal": the
 * grant was revoked or expired — the account needs reconnecting). */
export interface EventFailure {
  account_id: number;
  email: string;
  kind: "transient" | "terminal";
  message: string;
}

export interface EventsResult {
  events: Event[];
  failures: EventFailure[];
}

/** Events from every enabled Google Calendar whose window intersects the
 * inclusive [start, end] day window — the same day-window contract as
 * fetchCalendarTasks, on Events' own endpoint so Google's reachability never
 * slows down Task rendering. Never blank on a failure: `failures` names
 * whichever accounts didn't answer while `events` still carries every
 * account that did. `force` bypasses the backend's short-lived cache — the
 * Calendar toolbar's manual refresh, which doubles as the Retry affordance
 * for a failed account (issue #109). */
export function fetchCalendarEvents(
  rangeStart: string,
  rangeEnd: string,
  force = false,
  signal?: AbortSignal,
): Promise<EventsResult> {
  const forceParam = force ? "&force=true" : "";
  return request(`/api/v1/events?range_start=${rangeStart}&range_end=${rangeEnd}${forceParam}`, {
    signal,
  });
}

/** Undated open tasks — the unscheduled panel's query. */
export function fetchUnscheduledTasks(): Promise<Page<Task>> {
  return request("/api/v1/tasks?scheduled=false&completed=false&limit=200");
}

/** The filters a search combines with its query — null means "any". */
export interface SearchFilters extends ListTagPriorityFilters {
  completed: boolean | null;
}

/** Tasks matching the query in title, description or Check Item titles,
 * narrowed by the filters. Callers skip the call for a blank query — the
 * API returns nothing for one. */
export function fetchSearchTasks(query: string, filters: SearchFilters): Promise<Page<Task>> {
  const params = new URLSearchParams({ search: query, limit: "200" });
  appendListTagPriorityParams(params, filters);
  if (filters.completed !== null) {
    params.set("completed", String(filters.completed));
  }
  return request(`/api/v1/tasks?${params.toString()}`);
}

/** Absent fields stay unchanged; explicit null is rejected by the API,
 * except section_id, where null moves the task out of its Section,
 * start_date / due_date / time_zone, where null clears the schedule, and
 * recurrence, where null stops the task repeating.
 * tag_ids replaces the task's whole tag set; reminders replaces the whole
 * reminder set ([] clears it). */
export interface TaskPatch {
  title?: string;
  completed?: boolean;
  list_id?: number;
  description?: string;
  priority?: Priority;
  tag_ids?: number[];
  section_id?: number | null;
  sort_order?: number;
  start_date?: string | null;
  due_date?: string | null;
  is_all_day?: boolean;
  time_zone?: string | null;
  reminders?: string[];
  recurrence?: string | null;
  /** null detaches the Task from its Key Result. */
  key_result_id?: number | null;
  /** Duration estimate in minutes (#563); null removes it. */
  estimate_minutes?: number | null;
}

export function updateTask(taskId: number, patch: TaskPatch): Promise<Task> {
  return request(`/api/v1/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/** Replaces a Task's planned work block whole (#558); null removes it.
 * Kept apart from TaskPatch, which optimistic updates spread onto a Task:
 * the written block has no `end` until the server computes it. */
export function updatePlannedWork(taskId: number, plannedWork: PlannedWork | null): Promise<Task> {
  return request(`/api/v1/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify({ planned_work: plannedWork }),
  });
}

export function deleteTask(taskId: number): Promise<void> {
  return request(`/api/v1/tasks/${taskId}`, { method: "DELETE" });
}

/** Check Item mutations return the full parent Task (composition). */
export function createCheckItem(taskId: number, title: string, requestId?: string): Promise<Task> {
  return request(`/api/v1/tasks/${taskId}/check-items`, {
    method: "POST",
    body: JSON.stringify({ title, request_id: requestId }),
  });
}

/** Absent fields stay unchanged; explicit null is rejected by the API. */
export interface CheckItemPatch {
  title?: string;
  done?: boolean;
  sort_order?: number;
}

export function updateCheckItem(
  taskId: number,
  checkItemId: number,
  patch: CheckItemPatch,
  options: { autoComplete?: boolean } = {},
): Promise<Task> {
  // autoComplete: false ticks without completing the parent Task (Now, #550).
  const query = options.autoComplete === false ? "?auto_complete=false" : "";
  return request(`/api/v1/tasks/${taskId}/check-items/${checkItemId}${query}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteCheckItem(taskId: number, checkItemId: number): Promise<void> {
  return request(`/api/v1/tasks/${taskId}/check-items/${checkItemId}`, { method: "DELETE" });
}

/** The two Habit types — named on the wire, like Priority. */
export type HabitType = "boolean" | "numeric";

/** A Habit — a recurring practice tracked by Check-ins rather than completion. */
export interface Habit {
  id: number;
  name: string;
  type: HabitType;
  /** The Numeric target and one tap's increment; Boolean habits keep 1 / 1. */
  target: number;
  step: number;
  unit: string | null;
  icon: string | null;
  color: string | null;
  encouragement: string;
  /** RRULE frequency content: FREQ=DAILY, FREQ=WEEKLY;BYDAY=... or
   * FREQ=WEEKLY;TT_TIMES=N (N times per week). */
  frequency: string;
  /** Archived Habits leave the today screen but keep their whole history. */
  is_archived: boolean;
  created_at: string;
  /** The Habit's pauses, oldest first (issue #559). Optional on the wire
   * only for an older server, which sends none. */
  pauses?: HabitPause[];
  /** The Habit's skipped days (YYYY-MM-DD), oldest first (issue #564).
   * Optional on the wire only for an older server, which sends none. */
  skips?: string[];
}

/** A Habit pause (issue #559): an explicit interval of local days, both
 * ends inclusive, whose days are neither done nor missed. A null
 * `end_date` is open-ended. */
export interface HabitPause {
  id: number;
  habit_id: number;
  start_date: string;
  end_date: string | null;
}

export interface HabitPauseInput {
  start_date: string;
  end_date: string | null;
}

/** Pause a Habit. Refused (409 `pause_conflicts_with_check_ins`, with the
 * dates in `error.details.dates`) when Check-ins fall inside the interval. */
export function createHabitPause(habitId: number, input: HabitPauseInput): Promise<HabitPause> {
  return request(`/api/v1/habits/${habitId}/pauses`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Edit pause: move either end, or a null end for open-ended. */
export function updateHabitPause(
  habitId: number,
  pauseId: number,
  input: HabitPauseInput,
): Promise<HabitPause> {
  return request(`/api/v1/habits/${habitId}/pauses/${pauseId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Resume today: the pause ends yesterday (or goes, if it began today or
 * later), so `today` is eligible again. Answers with the Habit. */
export function resumeHabitPause(habitId: number, pauseId: number, today: string): Promise<Habit> {
  return request(`/api/v1/habits/${habitId}/pauses/${pauseId}/resume`, {
    method: "POST",
    body: JSON.stringify({ today }),
  });
}

/** Skip one scheduled day on purpose (issue #564): no Check-in, neither
 * done nor missed. Refused on an unscheduled day (422
 * `skip_not_scheduled`), a paused day (409 `habit_day_paused`) or a day
 * holding a Check-in (409 `skip_conflicts_with_check_in`, the date in
 * `error.details.dates`). */
export function skipHabitDay(
  habitId: number,
  day: string,
): Promise<{ habit_id: number; date: string }> {
  return request(`/api/v1/habits/${habitId}/skips/${day}`, { method: "PUT" });
}

/** Undo a skip: the day is eligible again and accepts a Check-in. */
export function unskipHabitDay(habitId: number, day: string): Promise<void> {
  return request(`/api/v1/habits/${habitId}/skips/${day}`, { method: "DELETE" });
}

/** A Check-in — one day's progress on a Habit, keyed by (habit, date). */
export interface CheckIn {
  id: number;
  habit_id: number;
  /** The local calendar day (YYYY-MM-DD) the user checked in. */
  date: string;
  value: number;
}

/** All Habits, or — with `due` (the caller's local day) — exactly the ones
 * scheduled that day: the today's-Habits screen's query. */
export function fetchHabits(due?: string): Promise<Page<Habit>> {
  return request(due === undefined ? "/api/v1/habits" : `/api/v1/habits?due=${due}`);
}

export interface HabitCreateInput {
  name: string;
  type?: HabitType;
  target?: number;
  step?: number;
  unit?: string;
  icon?: string;
  color?: string;
  encouragement?: string;
  frequency?: string;
}

export function createHabit(input: HabitCreateInput): Promise<Habit> {
  return request("/api/v1/habits", { method: "POST", body: JSON.stringify(input) });
}

/** Absent fields stay unchanged; explicit null clears unit / icon / color.
 * Becoming Numeric requires a target in the same patch; becoming Boolean
 * sweeps target / step / unit back to their defaults. */
export interface HabitPatch {
  name?: string;
  type?: HabitType;
  target?: number;
  step?: number;
  unit?: string | null;
  icon?: string | null;
  color?: string | null;
  encouragement?: string;
  frequency?: string;
  is_archived?: boolean;
}

export function updateHabit(habitId: number, patch: HabitPatch): Promise<Habit> {
  return request(`/api/v1/habits/${habitId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

/** Deletes the Habit and its whole Check-in history. */
export function deleteHabit(habitId: number): Promise<void> {
  return request(`/api/v1/habits/${habitId}`, { method: "DELETE" });
}

/** Upsert the day's Check-in — one row per (habit, date) however often it is
 * called, so re-taps and corrections are idempotent. A Boolean check-in is
 * always value 1; a Numeric one stores the day's accumulated value. */
export function putCheckIn(habitId: number, date: string, value: number): Promise<CheckIn> {
  return request(`/api/v1/habits/${habitId}/check-ins/${date}`, {
    method: "PUT",
    body: JSON.stringify({ value }),
  });
}

/** Undo the day's Check-in (a Boolean re-tap, or a correction). */
export function removeCheckIn(habitId: number, date: string): Promise<void> {
  return request(`/api/v1/habits/${habitId}/check-ins/${date}`, { method: "DELETE" });
}

/** The day's Check-ins across every Habit — the today's-screen query. */
export function fetchCheckIns(date: string): Promise<Page<CheckIn>> {
  return request(`/api/v1/check-ins?date=${date}`);
}

/** One checked-in day of the yearly heatmap; intensity is the value's share
 * of the Target (0..1], so Numeric habits render partial fills. */
export interface HeatmapDay {
  date: string;
  value: number;
  intensity: number;
}

/** The server-computed Habit statistics: the current Streak, one calendar
 * year of heatmap days (sparse — only days with Check-ins), and the Habit
 * start `eligible_from` (YYYY-MM-DD, the caller's local day): days before it
 * are not started, never missed. */
export interface HabitStats {
  streak: number;
  heatmap: HeatmapDay[];
  eligible_from: string;
  /** The week holding `today` for an N-times-per-week Habit (issue #568);
   * null (or absent, from an older server) for daily and weekday Habits. */
  week?: HabitWeek | null;
}

/** A times-per-week Habit's week, Monday to Sunday. A pause or skip inside it
 * never lowers `target`; only a pause over the whole week (from the Habit
 * start) sets `excluded`, and then it counts as neither met nor missed. */
export interface HabitWeek {
  start: string;
  end: string;
  target: number;
  /** Days whose Check-in met the Habit's Target. */
  done: number;
  remaining: number;
  paused_days: number;
  skipped_days: number;
  excluded: boolean;
}

/** Statistics as of `today` (the caller's local day), with the Habit start
 * read in the browser's time zone; `year` picks which calendar year the
 * heatmap covers, defaulting to today's. */
export function fetchHabitStats(
  habitId: number,
  today: string,
  year?: number,
): Promise<HabitStats> {
  const tz = encodeURIComponent(browserTimeZone());
  const scope = year === undefined ? "" : `&year=${year}`;
  return request(`/api/v1/habits/${habitId}/stats?today=${today}&tz=${tz}${scope}`);
}

/** A Goal's status (ADR 0012); only "active" is exercised in this slice. */
export type GoalStatus = "active" | "closed" | "abandoned";

/** A Key Result's value source (ADR 0012). "manual" is typed in; the other
 * two are computed on read and reject writes to current_value (409). */
export type KeyResultSource = "manual" | "habit_checkins" | "task_count";

/** One measurable number belonging to a Goal (ADR 0012). `ratio` and, for
 * automatic sources, `current_value` are computed server-side on every
 * read — never edited locally as if they were plain fields. */
export interface KeyResult {
  id: number;
  goal_id: number;
  name: string;
  source: KeyResultSource;
  start_value: number;
  target_value: number;
  current_value: number;
  source_habit_id: number | null;
  sort_order: number;
  ratio: number;
}

export interface KeyResultCreateInput {
  name: string;
  source?: KeyResultSource;
  start_value?: number;
  target_value?: number;
  current_value?: number;
  source_habit_id?: number;
}

/** Absent fields stay unchanged. current_value is rejected with 409 for
 * automatic Key Results. */
export interface KeyResultPatch {
  name?: string;
  start_value?: number;
  target_value?: number;
  current_value?: number;
  sort_order?: number;
}

/** A Goal — a durable outcome with a window (ADR 0012). `obstacle` and
 * `if_then_plan` are WOOP framing on top of the OKR spine, both optional so
 * a Goal is creatable in seconds. `start_date`/`end_date` are null only for
 * the Sprint-Goal-seeded focused Goal (issue #238). `score` is the
 * unweighted mean of the Key Results' ratios, or null with none. */
export interface Goal {
  id: number;
  title: string;
  description: string;
  obstacle: string | null;
  if_then_plan: string | null;
  /** YYYY-MM-DD, defaulting to the current quarter on create. */
  start_date: string | null;
  end_date: string | null;
  status: GoalStatus;
  is_focused: boolean;
  final_score: number | null;
  retro: string | null;
  key_results: KeyResult[];
  score: number | null;
  created_at: string;
}

export interface GoalCreateInput {
  title: string;
  description?: string;
  obstacle?: string;
  if_then_plan?: string;
  start_date?: string;
  end_date?: string;
}

export function fetchGoals(): Promise<Page<Goal>> {
  return request("/api/v1/goals");
}

export function createGoal(input: GoalCreateInput): Promise<Goal> {
  return request("/api/v1/goals", { method: "POST", body: JSON.stringify(input) });
}

/** Absent fields stay unchanged; explicit null clears obstacle / if_then_plan / retro. */
export interface GoalPatch {
  title?: string;
  description?: string;
  obstacle?: string | null;
  if_then_plan?: string | null;
  start_date?: string;
  end_date?: string;
  status?: GoalStatus;
  is_focused?: boolean;
  retro?: string | null;
}

export function updateGoal(goalId: number, patch: GoalPatch): Promise<Goal> {
  return request(`/api/v1/goals/${goalId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteGoal(goalId: number): Promise<void> {
  return request(`/api/v1/goals/${goalId}`, { method: "DELETE" });
}

/** Key Result mutations return the full parent Goal (ADR 0012) — a Key
 * Result has no life outside its Goal, so there's no top-level collection. */
export function createKeyResult(goalId: number, input: KeyResultCreateInput): Promise<Goal> {
  return request(`/api/v1/goals/${goalId}/key-results`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateKeyResult(
  goalId: number,
  keyResultId: number,
  patch: KeyResultPatch,
): Promise<Goal> {
  return request(`/api/v1/goals/${goalId}/key-results/${keyResultId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteKeyResult(goalId: number, keyResultId: number): Promise<void> {
  return request(`/api/v1/goals/${goalId}/key-results/${keyResultId}`, { method: "DELETE" });
}

/** The Goal Stand-up shows (ADR 0012, issue #238): only the focused one,
 * with its Key Result progress, or null if none is focused. */
export function fetchFocusedGoal(): Promise<Goal | null> {
  return request("/api/v1/stand-up/focused-goal");
}

/** The two Focus Session modes: a Pomo counts down, a Stopwatch counts up. */
export type FocusMode = "pomo" | "stopwatch";

/** A Focus Session — one persisted period of focused work, optionally linked
 * to a Task or Habit. Timers tick client-side; the API stores finished (or
 * retroactively added) periods only. */
export interface FocusSession {
  id: number;
  mode: FocusMode;
  task_id: number | null;
  habit_id: number | null;
  started_at: string;
  ended_at: string;
  /** Wall-clock seconds spent paused: recorded focus time stays honest. */
  pause_seconds: number;
  /** Honest focus time: the wall-clock span minus the paused part (computed
   * server-side, never stored). */
  duration_seconds: number;
  note: string;
  created_at: string;
}

/** Focus Sessions, most recently started first — the history view. */
export function fetchFocusSessions(): Promise<Page<FocusSession>> {
  return request("/api/v1/focus-sessions");
}

export interface FocusSessionCreateInput {
  mode: FocusMode;
  task_id?: number;
  habit_id?: number;
  started_at: string;
  ended_at: string;
  pause_seconds?: number;
  note?: string;
  /** The run's client-generated identity (#546): repeating a create with it
   * returns the session already recorded instead of recording another. */
  client_run_id?: string;
}

export function createFocusSession(input: FocusSessionCreateInput): Promise<FocusSession> {
  return request("/api/v1/focus-sessions", { method: "POST", body: JSON.stringify(input) });
}

/** Absent fields stay unchanged; explicit null unlinks task_id / habit_id
 * (linking one side clears the other — at most one link ever). */
export interface FocusSessionPatch {
  task_id?: number | null;
  habit_id?: number | null;
  started_at?: string;
  ended_at?: string;
  pause_seconds?: number;
  note?: string;
}

export function updateFocusSession(
  sessionId: number,
  patch: FocusSessionPatch,
): Promise<FocusSession> {
  return request(`/api/v1/focus-sessions/${sessionId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteFocusSession(sessionId: number): Promise<void> {
  return request(`/api/v1/focus-sessions/${sessionId}`, { method: "DELETE" });
}

/** Open tasks across every List — the Focus link picker's choices, and the
 * client-side source for the sidebar's open-Task counts (issue #195): held
 * once and reconciled as Tasks change, never an aggregate endpoint. */
export function fetchOpenTasks(): Promise<Page<Task>> {
  return request("/api/v1/tasks?completed=false&limit=200");
}

/** A Timer — a saved Focus Session preset (name + mode + duration,
 * optionally pre-linked to a Task or Habit), so recurring scenarios like
 * "Reading 30m" start in one tap. */
export interface Timer {
  id: number;
  name: string;
  mode: FocusMode;
  /** The Pomo countdown length; a Stopwatch preset has none. */
  duration_seconds: number | null;
  task_id: number | null;
  habit_id: number | null;
  created_at: string;
}

export function fetchTimers(): Promise<Page<Timer>> {
  return request("/api/v1/timers");
}

export interface TimerCreateInput {
  name: string;
  mode: FocusMode;
  duration_seconds?: number;
  task_id?: number;
  habit_id?: number;
}

export function createTimer(input: TimerCreateInput): Promise<Timer> {
  return request("/api/v1/timers", { method: "POST", body: JSON.stringify(input) });
}

/** Absent fields stay unchanged; explicit null drops the duration (Stopwatch
 * presets have none) or unlinks task_id / habit_id. */
export interface TimerPatch {
  name?: string;
  mode?: FocusMode;
  duration_seconds?: number | null;
  task_id?: number | null;
  habit_id?: number | null;
}

export function updateTimer(timerId: number, patch: TimerPatch): Promise<Timer> {
  return request(`/api/v1/timers/${timerId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteTimer(timerId: number): Promise<void> {
  return request(`/api/v1/timers/${timerId}`, { method: "DELETE" });
}

export interface FocusDayTotal {
  date: string;
  seconds: number;
}

/** One Monday-started week's focus total. */
export interface FocusWeekTotal {
  start: string;
  seconds: number;
}

export interface FocusTaskTotal {
  task_id: number;
  title: string;
  seconds: number;
}

export interface FocusHabitTotal {
  habit_id: number;
  name: string;
  seconds: number;
}

/** Server-computed focus statistics over an inclusive day range — sparse:
 * only days / weeks / rows with focus appear. */
export interface FocusStats {
  days: FocusDayTotal[];
  weeks: FocusWeekTotal[];
  tasks: FocusTaskTotal[];
  habits: FocusHabitTotal[];
}

/** Statistics over [start, end]; a session counts toward the local day it
 * started in `tz` (the browser timezone). */
export function fetchFocusStats(start: string, end: string, tz: string): Promise<FocusStats> {
  return request(`/api/v1/focus-stats?start=${start}&end=${end}&tz=${encodeURIComponent(tz)}`);
}

/** A Stand-up Bullet's section, in display order. */
export type StandupSection = "yesterday" | "today" | "blockers";

export interface StandupBullet {
  id: number;
  section: StandupSection;
  text: string;
  sort_order: number;
}

/** The history list's row shape — no Bullets, one per persisted date. */
export interface StandupEntrySummary {
  id: number;
  date: string;
  sprint_goal_snapshot: string;
}

export interface StandupEntry extends StandupEntrySummary {
  bullets: StandupBullet[];
}

/** The history list — only dates with an actual persisted Entry, newest first. */
export function fetchStandupEntries(): Promise<Page<StandupEntrySummary>> {
  return request("/api/v1/stand-up/entries");
}

/** Rejects with a "not_found" ApiError when `date` has no persisted Entry —
 * the caller renders an empty, immediately-editable form in that case. */
export function fetchStandupEntry(date: string): Promise<StandupEntry> {
  return request(`/api/v1/stand-up/entries/${date}`);
}

export function deleteStandupEntry(date: string): Promise<void> {
  return request(`/api/v1/stand-up/entries/${date}`, { method: "DELETE" });
}

/** Bullet mutations return the full parent Entry (composition), and lazily
 * create it on the first Bullet saved for `date`. */
export function createStandupBullet(
  date: string,
  section: StandupSection,
  text: string,
): Promise<StandupEntry> {
  return request(`/api/v1/stand-up/entries/${date}/bullets`, {
    method: "POST",
    body: JSON.stringify({ section, text }),
  });
}

/** Absent fields stay unchanged; explicit null is rejected by the API. */
export interface StandupBulletPatch {
  text?: string;
  sort_order?: number;
}

export function updateStandupBullet(
  date: string,
  bulletId: number,
  patch: StandupBulletPatch,
): Promise<StandupEntry> {
  return request(`/api/v1/stand-up/entries/${date}/bullets/${bulletId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteStandupBullet(date: string, bulletId: number): Promise<void> {
  return request(`/api/v1/stand-up/entries/${date}/bullets/${bulletId}`, { method: "DELETE" });
}

/** A read-only Today chip suggestion sourced from the Today Smart List
 * (open Tasks) or completed on the selected date — not persisted, no
 * dismissal/seen-state. `completed` marks chips sourced from finished work
 * so done reads apart from planned (#284). */
export interface StandupSuggestion {
  task_id: number;
  title: string;
  completed?: boolean;
}

/** Opt-in suggestion chips for the Today section, judged against `date`
 * (the caller's local day): the Today Smart List plus Tasks completed on
 * `date` itself, bucketed in `tz` (the browser timezone) so the day boundary
 * is the user's own, not UTC. */
export function fetchTodaySuggestions(date: string, tz: string): Promise<StandupSuggestion[]> {
  return request(`/api/v1/stand-up/suggestions/today?date=${date}&tz=${encodeURIComponent(tz)}`);
}

/** A suggestion chip for the Yesterday section: the title of a Task
 * completed, or a Completed Occurrence logged, on the day before `date`,
 * plus that prior day's own Stand-up "Today" bullets (issue #147). A pure
 * read — no suggestion state is persisted or tracked as seen. */
export interface StandupYesterdaySuggestion {
  title: string;
}

export function fetchYesterdaySuggestions(
  date: string,
  tz: string,
): Promise<StandupYesterdaySuggestion[]> {
  return request(
    `/api/v1/stand-up/suggestions/yesterday?date=${date}&tz=${encodeURIComponent(tz)}`,
  );
}

/** Whether the Stand-up nav item/route is visible at all (issue #140). A
 * UI-only visibility switch: turning it off never blocks the stand-up
 * routes above and never touches stored entries or bullets — the app
 * fetches this once at load to decide whether to show the nav item,
 * mirroring how GoogleStatus is fetched once for Settings. */
export interface StandupSettings {
  enabled: boolean;
}

export function fetchStandupSettings(): Promise<StandupSettings> {
  return request("/api/v1/settings/stand-up");
}

/** Now (issue #547): whether Today shows the Now panel. Off by default;
 * turning it off never clears the stored selection. */
export interface NowSettings {
  enabled: boolean;
}

export function fetchNowSettings(): Promise<NowSettings> {
  return request("/api/v1/settings/now");
}

export function updateNowSettings(enabled: boolean): Promise<NowSettings> {
  return request("/api/v1/settings/now", { method: "PUT", body: JSON.stringify({ enabled }) });
}

/** The one Task the User chose as Now, stored per User on its own endpoint
 * so writing it never touches another setting. Never changes the Task. */
export interface NowSelection {
  task_id: number | null;
}

export function fetchNowSelection(): Promise<NowSelection> {
  return request("/api/v1/now");
}

export function updateNowSelection(taskId: number | null): Promise<NowSelection> {
  return request("/api/v1/now", { method: "PUT", body: JSON.stringify({ task_id: taskId }) });
}

/** The optional resume note on the Now selection (issue #554): a short cue
 * for picking the work back up. Null or blank discards it; the server
 * clears it whenever the selection changes, is removed or is pruned. */
export interface ResumeNote {
  note: string | null;
}

export function fetchResumeNote(): Promise<ResumeNote> {
  return request("/api/v1/now/note");
}

export function updateResumeNote(note: string | null): Promise<ResumeNote> {
  return request("/api/v1/now/note", { method: "PUT", body: JSON.stringify({ note }) });
}

/** The Now shortlist (issue #551): ordered alternatives beside Now. The
 * server dedupes, leaves out the Now Task and prunes finished entries. */
export interface NowShortlist {
  task_ids: number[];
}

export function fetchNowShortlist(): Promise<NowShortlist> {
  return request("/api/v1/now/shortlist");
}

export function updateNowShortlist(taskIds: number[]): Promise<NowShortlist> {
  return request("/api/v1/now/shortlist", {
    method: "PUT",
    body: JSON.stringify({ task_ids: taskIds }),
  });
}

export function updateStandupSettings(enabled: boolean): Promise<StandupSettings> {
  return request("/api/v1/settings/stand-up", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}

/** Whether each of Calendar/Goals/Habits/Focus/Assistant's nav item/route is
 * visible (this feature) — same UI-only visibility contract as Stand-up
 * above, one flag per section, fetched once at load. Tasks is never
 * included: it can't be hidden. */
export interface SectionSettings {
  calendar: boolean;
  goals: boolean;
  habits: boolean;
  focus: boolean;
  assistant: boolean;
}

export function fetchSectionSettings(): Promise<SectionSettings> {
  return request("/api/v1/settings/sections");
}

export function updateSectionSettings(settings: SectionSettings): Promise<SectionSettings> {
  return request("/api/v1/settings/sections", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** Active hours (issue #210): the band of the day the Calendar renders at
 * double height, compressing the hours outside it. Server-side, not in
 * layoutPrefs — the band describes the user, not a browser. `start`/`end`
 * are "HH:MM" wall-clock labels aligned to 30 minutes, start before end,
 * no wrap past midnight (the server rejects a band that breaks those). */
export interface ActiveHoursSettings {
  enabled: boolean;
  start: string;
  end: string;
}

export function fetchActiveHoursSettings(): Promise<ActiveHoursSettings> {
  return request("/api/v1/settings/active-hours");
}

export function updateActiveHoursSettings(
  settings: ActiveHoursSettings,
): Promise<ActiveHoursSettings> {
  return request("/api/v1/settings/active-hours", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** Planning window (issue #563): the band of each day the Calendar's
 * capacity summary measures. The User's own choice, separate from Active
 * hours (which only shapes the grid); off by default, 09:00–17:00 prefilled. */
export interface PlanningWindowSettings {
  enabled: boolean;
  start: string;
  end: string;
}

export function fetchPlanningWindowSettings(): Promise<PlanningWindowSettings> {
  return request("/api/v1/settings/planning-window");
}

export function updatePlanningWindowSettings(
  settings: PlanningWindowSettings,
): Promise<PlanningWindowSettings> {
  return request("/api/v1/settings/planning-window", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** Gentle return (issue #548): when on, Today collapses every earlier overdue
 * Task behind a counted disclosure. Chosen by the User, off by default;
 * presentation only — no Task date changes. */
export interface GentleReturnSettings {
  enabled: boolean;
}

export function fetchGentleReturnSettings(): Promise<GentleReturnSettings> {
  return request("/api/v1/settings/gentle-return");
}

export function updateGentleReturnSettings(
  settings: GentleReturnSettings,
): Promise<GentleReturnSettings> {
  return request("/api/v1/settings/gentle-return", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** Reminder notifications (issue #557): the User's opt-in to Reminder
 * delivery, off by default and private to them. Browser permission is per
 * device and stays in the browser; it is never sent here. */
export interface ReminderNotificationSettings {
  enabled: boolean;
}

export function fetchReminderNotificationSettings(): Promise<ReminderNotificationSettings> {
  return request("/api/v1/settings/reminder-notifications");
}

export function updateReminderNotificationSettings(
  settings: ReminderNotificationSettings,
): Promise<ReminderNotificationSettings> {
  return request("/api/v1/settings/reminder-notifications", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** Reminder delivery (issue #561, ADR 0019): a lease on one Reminder of
 * one Task occurrence that came due. The tab that claimed it shows it, then
 * reports `shown` or `failed` with `lease_token`; an unreported lease
 * expires and the server may hand it to another claim. */
export interface ReminderClaim {
  id: number;
  task_id: number;
  task_title: string;
  /** The Reminder: an ISO-8601 offset from the Task's date. */
  offset: string;
  /** The Task occurrence's due date this Reminder belongs to. */
  occurrence_due: string;
  fire_at: string;
  state: "claimed" | "shown" | "failed" | "snoozed";
  attempt: number;
  /** When a snoozed Reminder comes due again (issue #566); null if never
   * snoozed. Optional for servers before #566. */
  snoozed_until?: string | null;
  lease_token: string;
  lease_expires_at: string;
}

/** A ledger row as the server reports it, without a lease. */
export type ReminderDeliveryRead = Omit<ReminderClaim, "lease_token" | "lease_expires_at">;

/** Quiet hours (issue #567): a band of the day during which Reminder
 * notifications are held and notify once when it ends. "HH:MM" labels on
 * the tab's own wall clock; a start after the end wraps past midnight. A
 * notification setting only: Active hours never change delivery. */
export interface QuietHoursSettings {
  enabled: boolean;
  start: string;
  end: string;
}

export function fetchQuietHoursSettings(): Promise<QuietHoursSettings> {
  return request("/api/v1/settings/quiet-hours");
}

export function updateQuietHoursSettings(
  settings: QuietHoursSettings,
): Promise<QuietHoursSettings> {
  return request("/api/v1/settings/quiet-hours", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** A Reminder that fired inside Quiet hours and waits for `deliver_at`,
 * the band's end (issue #567). */
export interface HeldReminder {
  task_id: number;
  task_title: string;
  offset: string;
  fire_at: string;
  deliver_at: string;
}

export interface ReminderClaimPage {
  items: ReminderClaim[];
  /** Held by Quiet hours right now (absent from an older server). */
  held?: HeldReminder[];
  /** When the Quiet hours band holding now ends; null outside it. */
  quiet_until?: string | null;
}

/** Claims the Reminders due now that no other tab holds. `tz` anchors
 * all-day Tasks and Quiet hours; nothing is claimed while the User's
 * opt-in is off or while Quiet hours are on. */
export function claimDueReminders(tz: string): Promise<ReminderClaimPage> {
  return request(`/api/v1/reminder-deliveries/claim?tz=${encodeURIComponent(tz)}`, {
    method: "POST",
  });
}

export function reportReminderDelivery(
  claim: ReminderClaim,
  outcome: "shown" | "failed",
): Promise<unknown> {
  return request(`/api/v1/reminder-deliveries/${claim.id}/${outcome}`, {
    method: "POST",
    body: JSON.stringify({ lease_token: claim.lease_token }),
  });
}

/** Snoozes one delivered Reminder (issue #566): it comes due again
 * `minutes` from now. Only the delivery ledger changes; the Task's dates
 * and Reminder offsets stay as they are. 409 `reminder_stale` when the
 * occurrence is gone (Task completed, redated, Reminder removed). */
export function snoozeReminder(id: number, minutes: number): Promise<ReminderDeliveryRead> {
  return request(`/api/v1/reminder-deliveries/${id}/snooze`, {
    method: "POST",
    body: JSON.stringify({ minutes }),
  });
}

/** A Reminder whose delivery window closed unseen (issue #565): listed
 * in-app, never replayed as a late notification. (`task_id`, `offset`,
 * `occurrence_due`) names it for dismissal. */
export interface MissedReminder {
  task_id: number;
  task_title: string;
  offset: string;
  /** The Task occurrence's due date this Reminder belongs to. */
  occurrence_due: string;
  fire_at: string;
  /** The Task's, so the occurrence reads as the Task shows its date. */
  is_all_day: boolean;
  time_zone: string | null;
  /** Its ledger row, when a tab ever claimed it: snoozed with
   * `snoozeReminder`. Null for a Reminder no tab was open for, snoozed
   * with `snoozeMissedReminder` instead (#566). */
  delivery_id?: number | null;
}

/** The User's missed Reminders, newest first; empty while the opt-in is
 * off. `tz` anchors all-day Tasks. */
export function fetchMissedReminders(tz: string): Promise<{ items: MissedReminder[] }> {
  return request(`/api/v1/reminder-deliveries/missed?tz=${encodeURIComponent(tz)}`);
}

/** Dismisses a missed Reminder: the ledger records it, so it never comes
 * back or notifies. */
export function dismissMissedReminder(missed: MissedReminder, tz: string): Promise<unknown> {
  return request(`/api/v1/reminder-deliveries/missed/dismiss?tz=${encodeURIComponent(tz)}`, {
    method: "POST",
    body: JSON.stringify({
      task_id: missed.task_id,
      offset: missed.offset,
      occurrence_due: missed.occurrence_due,
    }),
  });
}

/** Snoozes a missed Reminder no tab ever claimed (#566): the server
 * creates its ledger row already snoozed, under the same key. Only the
 * ledger changes, never the Task. */
export function snoozeMissedReminder(
  missed: MissedReminder,
  minutes: number,
  tz: string,
): Promise<ReminderDeliveryRead> {
  return request(`/api/v1/reminder-deliveries/missed/snooze?tz=${encodeURIComponent(tz)}`, {
    method: "POST",
    body: JSON.stringify({
      task_id: missed.task_id,
      offset: missed.offset,
      occurrence_due: missed.occurrence_due,
      minutes,
    }),
  });
}
