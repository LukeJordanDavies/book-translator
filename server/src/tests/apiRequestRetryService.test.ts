import test from "node:test";
import assert from "node:assert/strict";
import {
  getApiErrorStatus,
  isRetryableApiError,
  retryTransientApiRequest,
} from "../services/apiRequestRetryService.js";

const noWait = async (_ms: number): Promise<void> => {};
const failure = (status: number, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`HTTP ${status}`), { status, ...extra });

test("returns a successful result without retrying", async () => {
  let calls = 0;
  const result = await retryTransientApiRequest(async () => {
    calls++;
    return "translated";
  }, { sleep: noWait });
  assert.equal(result, "translated");
  assert.equal(calls, 1);
});

test("retries a temporary server error and succeeds", async () => {
  let calls = 0;
  const result = await retryTransientApiRequest(async () => {
    if (++calls < 3) throw failure(503);
    return "bonjour";
  }, { sleep: noWait });
  assert.equal(result, "bonjour");
  assert.equal(calls, 3);
});

test("retries 408, 409, 425 and 429", () => {
  for (const status of [408, 409, 425, 429]) {
    assert.equal(isRetryableApiError(failure(status)), true);
  }
});

test("does not retry permanent HTTP failures", () => {
  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(isRetryableApiError(failure(status)), false);
  }
});

test("does not retry insufficient_quota even with HTTP 429", async () => {
  const error = failure(429, { error: { code: "insufficient_quota" } });
  let calls = 0;
  await assert.rejects(
    retryTransientApiRequest(async () => { calls++; throw error; }, { sleep: noWait }),
    (caught) => caught === error
  );
  assert.equal(calls, 1);
});

test("recognises transient connection errors", () => {
  assert.equal(isRetryableApiError(Object.assign(new Error("connection"), {
    name: "APIConnectionError",
  })), true);
  assert.equal(isRetryableApiError(Object.assign(new Error("timeout"), {
    name: "APIConnectionTimeoutError",
  })), true);
  assert.equal(isRetryableApiError(Object.assign(new Error("network"), {
    cause: { code: "ECONNRESET" },
  })), true);
});

test("never retries user cancellations", () => {
  assert.equal(isRetryableApiError(Object.assign(new Error("aborted"), {
    name: "AbortError",
  })), false);
  assert.equal(isRetryableApiError({ name: "APIUserAbortError" }), false);
});

test("honours the server's do-not-retry header", () => {
  assert.equal(isRetryableApiError(failure(503, {
    headers: new Headers({ "x-should-retry": "false" }),
  })), false);
});

test("uses exponential backoff when there is no Retry-After", async () => {
  const waits: number[] = [];
  let calls = 0;
  const error = failure(500);
  await assert.rejects(
    retryTransientApiRequest(async () => { calls++; throw error; }, {
      maxAttempts: 3,
      baseDelayMs: 200,
      sleep: async (ms) => { waits.push(ms); },
    }),
    (caught) => caught === error
  );
  assert.equal(calls, 3);
  assert.deepEqual(waits, [200, 400]);
});

test("respects Retry-After seconds", async () => {
  const waits: number[] = [];
  let calls = 0;
  await retryTransientApiRequest(async () => {
    if (++calls === 1) throw failure(429, { headers: { "Retry-After": "3" } });
    return "done";
  }, { sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [3000]);
});

test("respects retry-after-ms and caps excessive wait times", async () => {
  const waits: number[] = [];
  let calls = 0;
  await retryTransientApiRequest(async () => {
    if (++calls === 1) throw failure(429, {
      headers: new Headers({ "retry-after-ms": "200000" }),
    });
    return "ok";
  }, { maxDelayMs: 1000, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [1000]);
});

test("does not retry an ordinary application error", async () => {
  let calls = 0;
  const error = new Error("Invalid formatting markers");
  await assert.rejects(
    retryTransientApiRequest(async () => { calls++; throw error; }, { sleep: noWait }),
    (caught) => caught === error
  );
  assert.equal(calls, 1);
});

test("rejects invalid retry settings before calling the API", async () => {
  let calls = 0;
  await assert.rejects(
    retryTransientApiRequest(async () => { calls++; return "ok"; }, {
      maxAttempts: 0,
    }),
    /maxAttempts must be/
  );
  await assert.rejects(
    retryTransientApiRequest(async () => { calls++; return "ok"; }, {
      baseDelayMs: -1,
    }),
    /baseDelayMs must be/
  );
  assert.equal(calls, 0);
});

test("exposes HTTP status when available", () => {
  assert.equal(getApiErrorStatus(failure(503)), 503);
  assert.equal(getApiErrorStatus(new Error("unknown")), undefined);
});
