import "./FeedbackDialog.css";
import { useState } from "react";

import { ApiError, type FeedbackKind, sendFeedback } from "../api";
import { APP_VERSION } from "../version";
import { Modal } from "./Modal";

const KINDS: { value: FeedbackKind; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "feature_request", label: "Feature Request" },
];

function sendError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "feedback_rate_limited") {
      return "You can send up to 10 feedback items in 24 hours. Try again later.";
    }
    if (err.code === "feedback_not_allowed") {
      return "Sending feedback isn’t enabled for your account.";
    }
  }
  return "Couldn’t send your feedback. Try again.";
}

/** Send feedback (ADR 0023, #614): a kind (Bug by default) and a
 * description. The context an Admin needs (app version, route, user agent,
 * viewport, client time) is captured here, not typed by the User. */
export function FeedbackDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [description, setDescription] = useState("");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (sent) {
    return (
      <Modal title="Send feedback" onClose={onClose}>
        <p role="status" className="feedback-sent">
          Sent to the admins
        </p>
        <div className="feedback-actions">
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Send feedback" onClose={onClose} dismissible={!pending}>
      <form
        className="feedback-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || description.trim() === "") return;
          setPending(true);
          setError(null);
          sendFeedback({
            kind,
            description: description.trim(),
            context: {
              app_version: APP_VERSION,
              route: window.location.pathname,
              user_agent: navigator.userAgent,
              viewport: { width: window.innerWidth, height: window.innerHeight },
              client_time: new Date().toISOString(),
            },
          }).then(
            () => setSent(true),
            (err: unknown) => {
              setError(sendError(err));
              setPending(false);
            },
          );
        }}
      >
        <fieldset className="feedback-kinds" disabled={pending}>
          <legend>Kind</legend>
          {KINDS.map((option) => (
            <label key={option.value}>
              <input
                type="radio"
                name="feedback-kind"
                value={option.value}
                checked={kind === option.value}
                onChange={() => setKind(option.value)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        <label htmlFor="feedback-description">Description</label>
        <textarea
          id="feedback-description"
          rows={6}
          maxLength={5000}
          value={description}
          disabled={pending}
          autoFocus
          aria-describedby={error !== null ? "feedback-error" : undefined}
          onChange={(event) => setDescription(event.target.value)}
        />
        {error !== null && (
          <p id="feedback-error" role="alert" className="users-row-error">
            {error}
          </p>
        )}
        <div className="feedback-actions">
          <button type="button" className="btn-secondary" disabled={pending} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={pending || description.trim() === ""}
          >
            Send
          </button>
        </div>
      </form>
    </Modal>
  );
}
