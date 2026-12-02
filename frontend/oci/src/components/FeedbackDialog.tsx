import "./FeedbackDialog.css";
import { useEffect, useRef, useState } from "react";

import {
  ApiError,
  type FeedbackKind,
  MAX_SCREENSHOT_BYTES,
  MAX_SCREENSHOTS,
  SCREENSHOT_TYPES,
  sendFeedback,
} from "../api";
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
    if (err.code === "too_many_screenshots") {
      return `You can attach up to ${MAX_SCREENSHOTS} screenshots.`;
    }
    if (err.code === "screenshot_too_large") {
      return "Each screenshot must be 5 MB or smaller.";
    }
    if (err.code === "screenshot_type_not_allowed") {
      return "Screenshots must be PNG, JPEG or WebP images.";
    }
  }
  return "Couldn’t send your feedback. Try again.";
}

interface Attachment {
  file: File;
  url: string;
}

/** The images among `files`, or the reason one is refused. */
function checkScreenshots(
  files: File[],
  already: number,
): { accepted: File[]; error: string | null } {
  const accepted: File[] = [];
  let error: string | null = null;
  for (const file of files) {
    if (!SCREENSHOT_TYPES.includes(file.type)) {
      error = `${file.name} isn’t a PNG, JPEG or WebP image.`;
    } else if (file.size > MAX_SCREENSHOT_BYTES) {
      error = `${file.name} is larger than 5 MB.`;
    } else if (already + accepted.length >= MAX_SCREENSHOTS) {
      error = `You can attach up to ${MAX_SCREENSHOTS} screenshots.`;
    } else {
      accepted.push(file);
    }
  }
  return { accepted, error };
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
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const attach = (files: File[]): void => {
    if (files.length === 0 || pending) return;
    const { accepted, error: refused } = checkScreenshots(files, attachments.length);
    setAttachError(refused);
    const added = accepted.map((file) => ({ file, url: URL.createObjectURL(file) }));
    urls.current.push(...added.map((item) => item.url));
    setAttachments((current) => [...current, ...added]);
  };

  const detach = (item: Attachment): void => {
    URL.revokeObjectURL(item.url);
    setAttachments((current) => current.filter((candidate) => candidate !== item));
    setAttachError(null);
  };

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
        onPaste={(event) => {
          const images = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith("image/"),
          );
          if (images.length > 0) {
            event.preventDefault();
            attach(images);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || description.trim() === "") return;
          setPending(true);
          setError(null);
          sendFeedback(
            {
              kind,
              description: description.trim(),
              context: {
                app_version: APP_VERSION,
                route: window.location.pathname,
                user_agent: navigator.userAgent,
                viewport: { width: window.innerWidth, height: window.innerHeight },
                client_time: new Date().toISOString(),
              },
            },
            attachments.map((item) => item.file),
          ).then(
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
        <div
          data-testid="feedback-dropzone"
          className="feedback-dropzone"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            attach(Array.from(event.dataTransfer.files));
          }}
        >
          <p className="feedback-dropzone-hint">
            Paste or drop screenshots here, or{" "}
            <label className="feedback-attach">
              choose files
              <input
                type="file"
                accept={SCREENSHOT_TYPES.join(",")}
                multiple
                disabled={pending}
                onChange={(event) => {
                  attach(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </label>
            . Up to {MAX_SCREENSHOTS} PNG, JPEG or WebP images of 5 MB each.
          </p>
          {attachments.length > 0 && (
            <ul className="feedback-thumbnails">
              {attachments.map((item) => (
                <li key={item.url}>
                  <img src={item.url} alt={item.file.name} />
                  <button
                    type="button"
                    className="btn-secondary"
                    aria-label={`Remove ${item.file.name}`}
                    disabled={pending}
                    onClick={() => detach(item)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {attachError !== null && (
          <p role="alert" className="users-row-error">
            {attachError}
          </p>
        )}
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
