import "./FeedbackInbox.css";
import { useEffect, useState } from "react";

import {
  type FeedbackKind,
  type FeedbackStatus,
  feedbackScreenshotUrl,
  fetchFeedbackDetail,
  fetchFeedbackInbox,
  type InboxFeedback,
  type InboxFeedbackDetail,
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
 * Admins. Read-only here: a row opens its detail. */
export function FeedbackInbox(): React.JSX.Element {
  const [openId, setOpenId] = useState<number | null>(null);
  return openId === null ? (
    <InboxList onOpen={setOpenId} />
  ) : (
    <InboxDetail id={openId} onBack={() => setOpenId(null)} />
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

function InboxDetail({ id, onBack }: { id: number; onBack: () => void }): React.JSX.Element {
  const [detail, setDetail] = useState<Load<InboxFeedbackDetail>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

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
        </>
      )}
    </section>
  );
}
