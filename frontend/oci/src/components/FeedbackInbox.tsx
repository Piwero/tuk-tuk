import "./FeedbackInbox.css";
import { useEffect, useState } from "react";

import {
  ApiError,
  dismissFeedback,
  type FeedbackPosting,
  fetchFeedbackPosting,
  postFeedback,
  type FeedbackKind,
  type FeedbackStatus,
  feedbackScreenshotUrl,
  type FeedbackDraft,
  fetchFeedbackDetail,
  fetchFeedbackDraft,
  fetchFeedbackInbox,
  fetchMyFeedback,
  type InboxFeedback,
  type InboxFeedbackDetail,
  type MyFeedback,
  reopenFeedback,
  resetFeedbackDraft,
  rewriteFeedbackDraft,
  saveFeedbackDraft,
} from "../api";
import { useAssistantAvailable } from "../useAssistantAvailable";
import { LoadError, SkeletonRows } from "./TaskViewState";

const KIND_LABELS: Record<FeedbackKind, string> = {
  bug: "Bug",
  feature_request: "Feature Request",
};

const STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: "New",
  posted: "Posted",
  dismissed: "Dismissed",
};

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** The GitHub Issue a Posted Feedback became, as a link to it (#617). */
function IssueLink({
  number,
  url,
}: {
  number: number | null;
  url: string | null;
}): React.JSX.Element | null {
  if (number === null || url === null) return null;
  return (
    <>
      {" "}
      <a className="feedback-issue" href={url} target="_blank" rel="noopener noreferrer">
        #{number}
      </a>
    </>
  );
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

type Load<T> = { kind: "loading" } | { kind: "failed" } | { kind: "loaded"; value: T };

/** Settings › Feedback (ADR 0023, #620): every User's Feedback, shared by all
 * Admins. A row opens its detail, where an Admin dismisses or reopens it
 * (#616); `onChanged` lets the New badge be re-read afterwards. */
export function FeedbackInbox({ onChanged }: { onChanged?: () => void }): React.JSX.Element {
  const [openId, setOpenId] = useState<number | null>(null);
  return openId === null ? (
    <InboxList onOpen={setOpenId} />
  ) : (
    <InboxDetail id={openId} onBack={() => setOpenId(null)} onChanged={onChanged} />
  );
}

function InboxList({ onOpen }: { onOpen: (id: number) => void }): React.JSX.Element {
  const [list, setList] = useState<Load<InboxFeedback[]>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setList({ kind: "loading" });
    fetchFeedbackInbox().then(
      (page) => {
        if (!cancelled) setList({ kind: "loaded", value: page.items });
      },
      () => {
        if (!cancelled) setList({ kind: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <section aria-label="Feedback" className="feedback-inbox">
      {list.kind === "loading" && <SkeletonRows label="Loading feedback" count={3} />}
      {list.kind === "failed" && (
        <LoadError what="feedback" onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {list.kind === "loaded" && list.value.length === 0 && (
        <p className="feedback-empty">No feedback yet</p>
      )}
      {list.kind === "loaded" && list.value.length > 0 && (
        <table aria-label="Feedback" className="feedback-table">
          <thead>
            <tr>
              <th scope="col">Kind</th>
              <th scope="col">Reporter</th>
              <th scope="col">Date</th>
              <th scope="col">Description</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.value.map((item) => (
              <tr key={item.id} className="feedback-row">
                <td>{KIND_LABELS[item.kind]}</td>
                <td>{item.reporter.username}</td>
                <td>{formatWhen(item.created_at)}</td>
                <td>
                  <button type="button" className="feedback-open" onClick={() => onOpen(item.id)}>
                    {item.preview}
                  </button>
                </td>
                <td>
                  <span className={`feedback-status ${item.status}`}>
                    {STATUS_LABELS[item.status]}
                  </span>
                  <IssueLink number={item.issue_number} url={item.issue_url} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function InboxDetail({
  id,
  onBack,
  onChanged,
}: {
  id: number;
  onBack: () => void;
  onChanged?: () => void;
}): React.JSX.Element {
  const [detail, setDetail] = useState<Load<InboxFeedbackDetail>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [posting, setPosting] = useState<FeedbackPosting | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchFeedbackPosting().then(
      (value) => {
        if (!cancelled) setPosting(value);
      },
      () => {
        // Posting stays hidden when its availability cannot be read.
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function post(): Promise<void> {
    setBusy(true);
    setError("");
    try {
      const updated = await postFeedback(id);
      setDetail({ kind: "loaded", value: updated });
      onChanged?.();
      if (updated.issue_url !== null) {
        window.open(updated.issue_url, "_blank", "noopener,noreferrer");
      }
    } catch (failure) {
      setError(
        failure instanceof ApiError ? failure.message : "Couldn't post this feedback. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  function downloadScreenshots(detailValue: InboxFeedbackDetail): void {
    detailValue.screenshots
      .filter((shot) => !shot.expired)
      .forEach((shot, index) => {
        const link = document.createElement("a");
        link.href = feedbackScreenshotUrl(detailValue.id, shot.id);
        link.download = `feedback-${detailValue.id}-screenshot-${index + 1}.${IMAGE_EXTENSIONS[shot.content_type] ?? "png"}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      });
  }

  async function change(action: () => Promise<InboxFeedbackDetail>): Promise<void> {
    setBusy(true);
    setError("");
    try {
      const updated = await action();
      setDetail({ kind: "loaded", value: updated });
      setReason("");
      onChanged?.();
    } catch {
      setError("Couldn't update this feedback. Try again.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setDetail({ kind: "loading" });
    fetchFeedbackDetail(id).then(
      (value) => {
        if (!cancelled) setDetail({ kind: "loaded", value });
      },
      () => {
        if (!cancelled) setDetail({ kind: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  return (
    <section aria-label="Feedback detail" className="feedback-detail">
      <button type="button" className="feedback-back" onClick={onBack}>
        Back to inbox
      </button>
      {detail.kind === "loading" && <SkeletonRows label="Loading feedback" count={3} />}
      {detail.kind === "failed" && (
        <LoadError what="this feedback" onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {detail.kind === "loaded" && (
        <>
          <header>
            <h2>{KIND_LABELS[detail.value.kind]}</h2>
            <p className="feedback-meta">
              <span>{detail.value.reporter.username}</span> · {formatWhen(detail.value.created_at)}{" "}
              ·{" "}
              <span className={`feedback-status ${detail.value.status}`}>
                {STATUS_LABELS[detail.value.status]}
              </span>
            </p>
          </header>
          <p className="feedback-description">{detail.value.description}</p>
          {detail.value.status === "dismissed" && detail.value.dismissal_reason !== null && (
            <p className="feedback-reason">Reason: {detail.value.dismissal_reason}</p>
          )}
          <h3>Captured context</h3>
          <dl className="feedback-context">
            <dt>App version</dt>
            <dd>{detail.value.context.app_version}</dd>
            <dt>Page</dt>
            <dd>{detail.value.context.route}</dd>
            <dt>Browser</dt>
            <dd>{detail.value.context.user_agent}</dd>
            <dt>Viewport</dt>
            <dd>{`${detail.value.context.viewport.width} × ${detail.value.context.viewport.height}`}</dd>
            <dt>Sent at</dt>
            <dd>{formatWhen(detail.value.context.client_time)}</dd>
          </dl>
          {detail.value.screenshots_expired && (
            <p className="feedback-expired">Screenshots expired</p>
          )}
          {detail.value.screenshots.some((shot) => !shot.expired) && (
            <>
              <h3>Screenshots</h3>
              <ul className="feedback-screenshots">
                {detail.value.screenshots
                  .filter((shot) => !shot.expired)
                  .map((shot, index) => (
                    <li key={shot.id}>
                      <img
                        src={feedbackScreenshotUrl(detail.value.id, shot.id)}
                        alt={`Screenshot ${index + 1}`}
                      />
                    </li>
                  ))}
              </ul>
            </>
          )}
          <DraftEditor
            id={id}
            locked={detail.value.status === "posted"}
            onDirtyChange={setDraftDirty}
          />
          {detail.value.status === "new" && (
            <div className="feedback-actions">
              <label className="feedback-reason-field">
                Reason (optional)
                <textarea
                  value={reason}
                  maxLength={1000}
                  rows={2}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => void change(() => dismissFeedback(id, reason.trim() || null))}
              >
                Dismiss
              </button>
              {posting !== null && posting.repository !== null && (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy || !posting.has_token || draftDirty}
                    onClick={() => void post()}
                  >
                    Post to GitHub
                  </button>
                  <p className="feedback-hint">
                    {posting.has_token
                      ? draftDirty
                        ? "Save the draft to post your edits."
                        : `Posts the saved draft to ${posting.repository}.`
                      : `Add a GitHub Token for ${posting.repository.split("/")[0]} in Settings, with Issues: write, to post.`}
                  </p>
                </>
              )}
            </div>
          )}
          {detail.value.status === "posted" && (
            <div className="feedback-actions">
              <p>
                Posted as{" "}
                <IssueLink number={detail.value.issue_number} url={detail.value.issue_url} />
              </p>
              {detail.value.screenshots.some((shot) => !shot.expired) && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => downloadScreenshots(detail.value)}
                >
                  Download screenshots
                </button>
              )}
            </div>
          )}
          {detail.value.status === "dismissed" && (
            <div className="feedback-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => void change(() => reopenFeedback(id))}
              >
                Reopen
              </button>
            </div>
          )}
          {error !== "" && (
            <p role="alert" className="feedback-error">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** The draft of the future GitHub issue (#621), saved apart from the
 * original; locked once the Feedback is Posted. */
function DraftEditor({
  id,
  locked,
  onDirtyChange,
}: {
  id: number;
  locked: boolean;
  onDirtyChange: (dirty: boolean) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState<Load<FeedbackDraft>>({ kind: "loading" });
  const [fields, setFields] = useState<Pick<FeedbackDraft, "title" | "body" | "kind"> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const assistantAvailable = useAssistantAvailable();

  // Posting sends the saved draft, so unsaved edits must be saved first.
  const dirty =
    draft.kind === "loaded" &&
    fields !== null &&
    (fields.title !== draft.value.title ||
      fields.body !== draft.value.body ||
      fields.kind !== draft.value.kind);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    let cancelled = false;
    setDraft({ kind: "loading" });
    fetchFeedbackDraft(id).then(
      (value) => {
        if (cancelled) return;
        setDraft({ kind: "loaded", value });
        setFields({ title: value.title, body: value.body, kind: value.kind });
      },
      () => {
        if (!cancelled) setDraft({ kind: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  function settle(value: FeedbackDraft, note: string): void {
    setDraft({ kind: "loaded", value });
    setFields({ title: value.title, body: value.body, kind: value.kind });
    setMessage(note);
    setBusy(false);
  }

  function fail(): void {
    setMessage("Could not update the draft");
    setBusy(false);
  }

  function save(): void {
    if (fields === null) return;
    setBusy(true);
    setMessage(null);
    saveFeedbackDraft(id, fields).then((value) => settle(value, "Draft saved"), fail);
  }

  function rewrite(): void {
    setBusy(true);
    setRewriting(true);
    setMessage(null);
    setError(null);
    rewriteFeedbackDraft(id).then(
      (value) => {
        settle(value, "Draft rewritten");
        setRewriting(false);
      },
      (failure: unknown) => {
        setError(
          failure instanceof ApiError && failure.message !== ""
            ? failure.message
            : "The Assistant could not rewrite this",
        );
        setRewriting(false);
        setBusy(false);
      },
    );
  }

  function reset(): void {
    setBusy(true);
    setMessage(null);
    resetFeedbackDraft(id).then((value) => settle(value, "Draft reset"), fail);
  }

  return (
    <section aria-label="Draft" className="feedback-draft">
      <h3>Draft</h3>
      {draft.kind === "loading" && <SkeletonRows label="Loading draft" count={2} />}
      {draft.kind === "failed" && (
        <LoadError what="the draft" onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {draft.kind === "loaded" && fields !== null && (
        <>
          <label className="feedback-field">
            Title
            <input
              type="text"
              value={fields.title}
              disabled={locked}
              maxLength={256}
              onChange={(event) => setFields({ ...fields, title: event.target.value })}
            />
          </label>
          <label className="feedback-field">
            Kind
            <select
              value={fields.kind}
              disabled={locked}
              onChange={(event) =>
                setFields({ ...fields, kind: event.target.value as FeedbackKind })
              }
            >
              <option value="bug">{KIND_LABELS.bug}</option>
              <option value="feature_request">{KIND_LABELS.feature_request}</option>
            </select>
          </label>
          <label className="feedback-field">
            Body
            <textarea
              rows={8}
              value={fields.body}
              disabled={locked}
              onChange={(event) => setFields({ ...fields, body: event.target.value })}
            />
          </label>
          {locked ? (
            <p className="feedback-empty">Posted Feedback can no longer be edited.</p>
          ) : (
            <div className="feedback-draft-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={busy || fields.title.trim() === ""}
                onClick={save}
              >
                Save draft
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || !draft.value.edited}
                onClick={reset}
              >
                Reset to original
              </button>
              {assistantAvailable === true && (
                <button type="button" className="btn-secondary" disabled={busy} onClick={rewrite}>
                  {rewriting ? "Rewriting…" : "Rewrite with AI"}
                </button>
              )}
              {message !== null && <span role="status">{message}</span>}
              {error !== null && <span role="alert">{error}</span>}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Settings › My feedback (#616): the signed-in User's own Feedback, read-only,
 * with where each stands and, once dismissed, why. */
export function MyFeedbackList(): React.JSX.Element {
  const [list, setList] = useState<Load<MyFeedback[]>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setList({ kind: "loading" });
    fetchMyFeedback().then(
      (page) => {
        if (!cancelled) setList({ kind: "loaded", value: page.items });
      },
      () => {
        if (!cancelled) setList({ kind: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <section aria-label="My feedback" className="feedback-inbox">
      {list.kind === "loading" && <SkeletonRows label="Loading feedback" count={3} />}
      {list.kind === "failed" && (
        <LoadError what="your feedback" onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {list.kind === "loaded" && list.value.length === 0 && (
        <p className="feedback-empty">You haven't sent any feedback yet</p>
      )}
      {list.kind === "loaded" && list.value.length > 0 && (
        <ul className="feedback-mine">
          {list.value.map((item) => (
            <li key={item.id} className="feedback-mine-item">
              <p className="feedback-meta">
                <span>{KIND_LABELS[item.kind]}</span> · {formatWhen(item.created_at)} ·{" "}
                <span className={`feedback-status ${item.status}`}>
                  {STATUS_LABELS[item.status]}
                </span>
                <IssueLink number={item.issue_number} url={item.issue_url} />
              </p>
              <p className="feedback-description">{item.description}</p>
              {item.screenshots_expired && <p className="feedback-expired">Screenshots expired</p>}
              {item.status === "dismissed" && item.dismissal_reason !== null && (
                <p className="feedback-reason">Reason: {item.dismissal_reason}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
