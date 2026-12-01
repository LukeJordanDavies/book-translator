/**
 * Milestone 16 / Step 3. Pure helpers (no React or network calls).
 * Do not show arbitrary server exception text or stack traces to readers.
 */
export type RecoveryContext =
  | "book"
  | "progress"
  | "translation"
  | "job"
  | "export"
  | "upload"
  | "general";

export type RecoveryAction = "retry-read" | "check-status" | "open-translate" | "none";

export interface RecoveryGuidance {
  title: string;
  message: string;
  nextStep: string;
  action: RecoveryAction;
  actionLabel: string | null;
  category:
    | "connection"
    | "missing"
    | "conflict"
    | "limited"
    | "configuration"
    | "invalid"
    | "server"
    | "unexpected"
    | "job-failed";
}

export class ApiResponseError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Request failed (HTTP ${status})`);
    this.name = "ApiResponseError";
    this.status = status;
  }
}

/** Extract an HTTP error without trusting or displaying raw server exception text. */
export async function apiErrorFromResponse(
  response: Pick<Response, "status">,
): Promise<ApiResponseError> {
  return new ApiResponseError(response.status);
}

export function isAbortedRequest(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "name" in error &&
      error.name === "AbortError",
  );
}

function statusOf(error: unknown): number | null {
  if (error instanceof ApiResponseError) return error.status;
  if (error && typeof error === "object" && "status" in error) {
    const status = error.status;
    if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
      return status;
    }
  }
  return null;
}

function classify(error: unknown): RecoveryGuidance["category"] {
  const status = statusOf(error);
  if (status === 404 || status === 410) return "missing";
  if (status === 409 || status === 412) return "conflict";
  if (status === 429) return "limited";
  if (status === 401 || status === 403) return "configuration";
  if (status === 400 || status === 413 || status === 415 || status === 422) return "invalid";
  if (status !== null && status >= 500) return "server";
  if (status !== null) return "unexpected";

  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const text = raw.toLowerCase();
  if (error instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed|econnrefused|fetch failed/.test(text)) {
    return "connection";
  }
  if (/\b429\b|rate.?limit|quota exceeded|too many requests/.test(text)) return "limited";
  if (/\b401\b|invalid api.?key|unauthori[sz]ed|authentication failed/.test(text)) return "configuration";
  if (/\b409\b|conflict|stale edit|changed since/.test(text)) return "conflict";
  if (/invalid .*response|unexpected token.*json|json parse|invalid json/.test(text)) return "invalid";
  if (/timeout|timed out|temporarily unavailable/.test(text)) return "server";
  return "unexpected";
}

function actionFor(context: RecoveryContext): Pick<RecoveryGuidance, "action" | "actionLabel"> {
  if (context === "translation") return { action: "check-status", actionLabel: "Check job status" };
  if (context === "job") return { action: "open-translate", actionLabel: "Open translation controls" };
  if (context === "book") return { action: "retry-read", actionLabel: "Try opening again" };
  if (context === "progress") return { action: "retry-read", actionLabel: "Refresh status" };
  if (context === "export") return { action: "retry-read", actionLabel: "Check export again" };
  if (context === "upload") return { action: "none", actionLabel: null }; // Never repeat uploads automatically.
  return { action: "retry-read", actionLabel: "Try again" };
}

export function explainAppError(
  error: unknown,
  context: RecoveryContext,
  options: { stale?: boolean; jobFailed?: boolean } = {},
): RecoveryGuidance {
  const action = actionFor(context);
  const category = options.jobFailed ? "job-failed" : classify(error);

  if (category === "job-failed") {
    return {
      ...action,
      category,
      title: "Translation stopped",
      message: "The server reported that this translation job failed. Passages already saved are not automatically discarded.",
      nextStep: "Open Translate, check the job status and server logs, resolve the cause, then use the existing Resume control.",
    };
  }
  if (context === "progress") {
    return {
      ...action,
      category,
      title: options.stale ? "Progress may be out of date" : "Unable to check translation progress",
      message: options.stale
        ? "The last successful progress counts are still shown, but they may have changed."
        : "The app could not retrieve the current saved progress.",
      nextStep: "Check that the backend is running, then refresh status. A failed status check does not prove that translation has stopped.",
    };
  }
  if (context === "translation" && category === "connection") {
    return {
      ...action,
      category,
      title: "Could not confirm the translation command",
      message: "The connection was interrupted before the app could confirm whether the server accepted your command.",
      nextStep: "Check the job status before selecting Start or Resume again. The job may already be running.",
    };
  }
  if (category === "connection") {
    return {
      ...action, category,
      title: context === "book" ? "Unable to open the book" : "Cannot reach the backend",
      message: "The app could not connect to its local server.",
      nextStep: "Check that the Express backend is running, then try again. Your existing saved translations are not changed by this error.",
    };
  }
  if (category === "missing") {
    return {
      ...action, category, title: "Requested item was not found",
      message: "The server could not find the requested book or resource.",
      nextStep: "Check the selected book in Library. If it was removed, choose another book before continuing.",
    };
  }
  if (category === "conflict") {
    return {
      ...action, category, title: "The saved data has changed",
      message: "The server rejected a request because the current data no longer matches what the app expected.",
      nextStep: context === "translation"
        ? "Check the current job status first; do not repeat the command without checking."
        : "Refresh the latest data and review it before trying again.",
    };
  }
  if (category === "limited") {
    return {
      ...action, category, title: "Request limit reached",
      message: "The server or translation provider is temporarily limiting requests.",
      nextStep: "Check the backend logs and your API provider's limits. Try again after the limit clears; previously saved passages remain available.",
    };
  }
  if (category === "configuration") {
    return {
      ...action, category, title: "Request was not authorised",
      message: "The server or translation provider rejected the request's credentials or permissions.",
      nextStep: "Check the backend configuration and API credentials in your local environment. Do not paste API keys into error reports.",
    };
  }
  if (category === "invalid") {
    return {
      ...action, category,
      title: context === "upload" ? "Could not import this EPUB" : "The request or response was invalid",
      message: context === "upload"
        ? "The server could not process the selected file or request."
        : "The server rejected the data or returned information the app could not use.",
      nextStep: context === "upload"
        ? "Check that the file is a valid, supported EPUB and try a different file if needed."
        : "Refresh the data and check the backend logs for the specific validation error.",
    };
  }
  if (category === "server") {
    return {
      ...action, category, title: "Server could not complete the request",
      message: "The local backend or an upstream service reported an error.",
      nextStep: context === "translation"
        ? "Check the job status and backend logs before issuing another translation command."
        : "Check the backend terminal for the cause, then retry this read-only check.",
    };
  }
  return {
    ...action, category, title: "Something went wrong",
    message: "The app could not complete the operation.",
    nextStep: context === "translation"
      ? "Refresh the job status and check the backend terminal before repeating a translation command."
      : "Check the backend terminal, then try the read-only operation again.",
  };
}
