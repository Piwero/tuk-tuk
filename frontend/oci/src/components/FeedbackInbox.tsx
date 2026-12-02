import "./FeedbackInbox.css";
import { useEffect, useState } from "react";

import {
  dismissFeedback,
  type FeedbackKind,
  type FeedbackStatus,
  feedbackScreenshotUrl,
  fetchFeedbackDetail,
  fetchFeedbackInbox,
  fetchMyFeedback,
  type InboxFeedback,
  type InboxFeedbackDetail,
  type MyFeedback,
  reopenFeedback,
} from "../api";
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
          {detail.value.screenshots.length > 0 && (
            <>
              <h3>Screenshots</h3>
              <ul className="feedback-screenshots">
                {detail.value.screenshots.map((shot, index) => (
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
              </p>
              <p className="feedback-description">{item.description}</p>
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
