/// <reference types="node" />
import test from "node:test";
import assert from "node:assert/strict";
import {
  ApiResponseError,
  apiErrorFromResponse,
  explainAppError,
  isAbortedRequest,
} from "../src/errors/recoveryGuidance.ts";

function response(status: number) {
  return { status };
}

test("creates an HTTP error with a numeric status", async () => {
  const error = await apiErrorFromResponse(response(503));
  assert.ok(error instanceof ApiResponseError);
  assert.equal(error.status, 503);
});

test("does not include untrusted backend body in HTTP error", async () => {
  const error = await apiErrorFromResponse({ status: 500 });
  assert.doesNotMatch(error.message, /api key|stack|secret/i);
});

test("identifies a normal AbortError", () => {
  assert.equal(isAbortedRequest({ name: "AbortError" }), true);
});

test("does not treat other errors as an abort", () => {
  assert.equal(isAbortedRequest(new TypeError("Failed to fetch")), false);
});

test("distinguishes connection failure from a failed server-side job", () => {
  const guidance = explainAppError(new TypeError("Failed to fetch"), "progress");
  assert.equal(guidance.title, "Unable to check translation progress");
  assert.match(guidance.nextStep, /does not prove/i);
});

test("stale progress is expressly labelled stale", () => {
  const guidance = explainAppError(new TypeError("Failed to fetch"), "progress", { stale: true });
  assert.equal(guidance.title, "Progress may be out of date");
  assert.match(guidance.message, /last successful/i);
});

test("failed job has clear resume guidance", () => {
  const guidance = explainAppError(new Error("unexpected provider error"), "job", { jobFailed: true });
  assert.equal(guidance.title, "Translation stopped");
  assert.equal(guidance.action, "open-translate");
  assert.match(guidance.nextStep, /Resume/);
});

test("failed jobs retain existing translated blocks in wording", () => {
  const guidance = explainAppError(new Error("failed"), "job", { jobFailed: true });
  assert.match(guidance.message, /already saved/);
});

test("translation network failure does not advise an automatic POST retry", () => {
  const guidance = explainAppError(new TypeError("Failed to fetch"), "translation");
  assert.equal(guidance.action, "check-status");
  assert.match(guidance.nextStep, /before selecting Start or Resume again/);
});

test("book load failure offers a safe retry", () => {
  const guidance = explainAppError(new TypeError("Failed to fetch"), "book");
  assert.equal(guidance.title, "Unable to open the book");
  assert.equal(guidance.actionLabel, "Try opening again");
});

test("missing book yields a not-found explanation", () => {
  const guidance = explainAppError(new ApiResponseError(404), "book");
  assert.equal(guidance.category, "missing");
  assert.match(guidance.nextStep, /Library/);
});

test("gone resource (410) is treated as missing", () => {
  assert.equal(explainAppError(new ApiResponseError(410), "book").category, "missing");
});

test("conflicts advise refreshing current data", () => {
  const guidance = explainAppError(new ApiResponseError(409), "export");
  assert.equal(guidance.category, "conflict");
  assert.match(guidance.nextStep, /Refresh/);
});

test("precondition failure is a conflict", () => {
  assert.equal(explainAppError(new ApiResponseError(412), "export").category, "conflict");
});

test("HTTP 429 gives request-limit guidance", () => {
  const guidance = explainAppError(new ApiResponseError(429), "translation");
  assert.equal(guidance.category, "limited");
  assert.match(guidance.nextStep, /limits/i);
});

test("provider quota error text also maps to request limits", () => {
  assert.equal(explainAppError(new Error("rate limit exceeded"), "job").category, "limited");
});

test("HTTP 401 explains credential rejection without exposing credentials", () => {
  const guidance = explainAppError(new ApiResponseError(401), "translation");
  assert.equal(guidance.category, "configuration");
  assert.match(guidance.nextStep, /Do not paste API keys/);
});

test("HTTP 403 maps to authorisation", () => {
  assert.equal(explainAppError(new ApiResponseError(403), "general").category, "configuration");
});

test("malformed upload gives EPUB-specific recovery advice", () => {
  const guidance = explainAppError(new ApiResponseError(422), "upload");
  assert.equal(guidance.title, "Could not import this EPUB");
  assert.equal(guidance.action, "none");
});

test("large uploads are invalid rather than retried automatically", () => {
  assert.equal(explainAppError(new ApiResponseError(413), "upload").action, "none");
});

test("HTTP 503 is identified as a server error", () => {
  assert.equal(explainAppError(new ApiResponseError(503), "progress").category, "server");
});

test("an invalid progress payload is presented as a progress check failure", () => {
  const guidance = explainAppError(new Error("Invalid translation progress response"), "progress");
  assert.equal(guidance.title, "Unable to check translation progress");
});

test("export readiness errors have a read-only recovery action", () => {
  const guidance = explainAppError(new ApiResponseError(500), "export");
  assert.equal(guidance.action, "retry-read");
  assert.equal(guidance.actionLabel, "Check export again");
});

test("unknown errors never echo arbitrary exception content", () => {
  const secret = "TOP_SECRET_CUSTOMER_API_KEY";
  const guidance = explainAppError(new Error(secret), "general");
  assert.doesNotMatch(JSON.stringify(guidance), /TOP_SECRET_CUSTOMER_API_KEY/);
});

test("unknown non-Error values are handled safely", () => {
  const guidance = explainAppError({ privateKey: "hidden" }, "general");
  assert.equal(guidance.title, "Something went wrong");
  assert.doesNotMatch(JSON.stringify(guidance), /hidden/);
});

test("plain status-bearing errors are supported", () => {
  assert.equal(explainAppError({status: 404}, "book").category, "missing");
});

test("plain strings describing a network error are handled", () => {
  assert.equal(explainAppError("Failed to fetch", "book").category, "connection");
});

test("job status recovery never triggers translation directly", () => {
  const result = explainAppError(new Error("connection failed"), "job", {jobFailed:true});
  assert.notEqual(result.actionLabel, "Resume translation");
});
