import type { ReactNode } from "react";
import {
  explainAppError,
  type RecoveryContext,
} from "../errors/recoveryGuidance";
import "./RecoveryNotice.css";

interface RecoveryNoticeProps {
  error: unknown;
  context: RecoveryContext;
  stale?: boolean;
  jobFailed?: boolean;
  onRetry?: () => void;
  onOpenTranslate?: () => void;
  onDismiss?: () => void;
  /** An optional accessible label when the notice appears alongside status information. */
  label?: string;
  children?: ReactNode;
}

/** A safe, accessible error summary. It never sends requests on its own. */
export default function RecoveryNotice({
  error, context, stale = false, jobFailed = false,
  onRetry, onOpenTranslate, onDismiss, label, children,
}: RecoveryNoticeProps) {
  const guidance = explainAppError(error, context, { stale, jobFailed });
  const handler = guidance.action === "open-translate" ? onOpenTranslate : onRetry;
  return (
    <section className="recovery-notice" role="alert" aria-label={label ?? "Recovery instructions"}>
      <div className="recovery-notice-heading">
        <strong>{guidance.title}</strong>
        {onDismiss && (
          <button type="button" className="recovery-notice-dismiss" onClick={onDismiss} aria-label="Dismiss error">Dismiss</button>
        )}
      </div>
      <p>{guidance.message}</p>
      <p className="recovery-notice-next"><strong>What to do: </strong>{guidance.nextStep}</p>
      {children}
      {handler && guidance.actionLabel && (
        <button type="button" className="recovery-notice-action" onClick={handler}>
          {guidance.actionLabel}
        </button>
      )}
    </section>
  );
}
