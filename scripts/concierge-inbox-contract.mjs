const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const revision = (value) => Number.isSafeInteger(value) && value > 0;

// Deterministic exact JSON, not a request validator. Preserve explicit nulls,
// array order and reviewed text; reject values JSON.stringify would erase.
export function exactJSON(value) {
  function visit(item) {
    if (item === null || typeof item === "boolean") return item;
    if (typeof item === "string") {
      if (item !== item.normalize("NFC")) throw new Error("not_normalized");
      return item;
    }
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) {
      if (Object.keys(item).length !== item.length)
        throw new Error("invalid_json");
      return item.map(visit);
    }
    if (item && Object.getPrototypeOf(item) === Object.prototype)
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, visit(item[key])]),
      );
    throw new Error("invalid_json");
  }
  return JSON.stringify(visit(value));
}

export function freezeAttempt({ accountId, submissionId, current, review }) {
  if (!accountId || !uuid.test(submissionId))
    throw new Error("invalid_identity");
  if (
    !revision(current?.revision) ||
    !revision(current?.wordsRevision) ||
    review?.valid !== true ||
    review.revision !== current.revision ||
    review.wordsRevision !== current.wordsRevision
  )
    throw new Error("review_mismatch");
  if (review.serializerVersion !== 1 || current.request?.version !== 1)
    throw new Error("unsupported_version");
  const requestJSON = exactJSON(current.request);
  if (review.requestJSON !== requestJSON) throw new Error("review_mismatch");
  const id = submissionId.toLowerCase();
  return Object.freeze({
    accountId,
    submissionId: id,
    revision: current.revision,
    wordsRevision: current.wordsRevision,
    serializerVersion: 1,
    requestJSON,
    bodyJSON: exactJSON({
      submission_id: id,
      request: JSON.parse(requestJSON),
    }),
  });
}

function intact(attempt) {
  try {
    const request = JSON.parse(attempt.requestJSON);
    return (
      !!attempt.accountId &&
      uuid.test(attempt.submissionId) &&
      attempt.submissionId === attempt.submissionId.toLowerCase() &&
      revision(attempt.revision) &&
      revision(attempt.wordsRevision) &&
      attempt.serializerVersion === 1 &&
      request.version === 1 &&
      exactJSON(request) === attempt.requestJSON &&
      exactJSON({ submission_id: attempt.submissionId, request }) ===
        attempt.bodyJSON
    );
  } catch {
    return false;
  }
}

// Pure decisions only. The caller owns durable storage, authentication,
// validation and network IO. A retry always uses persisted bodyJSON.
export function decideAttempt(input) {
  const { accountId, event, attempt } = input;
  const blocked = (reason) => ({ kind: "blocked", visible: true, reason });
  if (attempt && accountId !== attempt.accountId)
    return { kind: "hidden", visible: false };
  if (!accountId) return { kind: "hidden", visible: false };
  if (attempt && !intact(attempt)) return blocked("invalid_attempt");
  if (event === "sign-in" || event === "reconnect")
    return { kind: "idle", visible: true };
  if (event === "send") {
    if (attempt) return blocked("unresolved_attempt");
    try {
      const frozen = freezeAttempt(input);
      return {
        kind: "submit",
        visible: true,
        attempt: frozen,
        call: { name: "submit_request", bodyJSON: frozen.bodyJSON },
      };
    } catch (error) {
      return blocked(error.message);
    }
  }
  if (!attempt) return blocked("missing_attempt");
  if (event === "retry")
    return {
      kind: "check",
      visible: true,
      call: {
        name: "read_request_by_submission",
        bodyJSON: exactJSON({ submission_id: attempt.submissionId }),
      },
    };
  if (event === "retry-missing") {
    if (
      input.explicitAction !== "retry" ||
      input.response?.status !== 404 ||
      input.response?.code !== "PT404"
    )
      return blocked("explicit_retry_required");
    return {
      kind: "submit",
      visible: true,
      attempt,
      call: { name: "submit_request", bodyJSON: attempt.bodyJSON },
    };
  }
  if (event === "receipt") {
    const receipt = input.response;
    try {
      if (
        !uuid.test(receipt?.receiptId) ||
        (input.expectedReceiptId &&
          receipt.receiptId.toLowerCase() !==
            input.expectedReceiptId.toLowerCase()) ||
        receipt.submissionId !== attempt.submissionId ||
        receipt.contractVersion !== 1 ||
        exactJSON(receipt.request) !== attempt.requestJSON ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(receipt.receivedAt)
      )
        return blocked("receipt_mismatch");
      return { kind: "accepted", visible: true, receipt };
    } catch {
      return blocked("receipt_mismatch");
    }
  }
  return blocked(event === "edit" ? "unresolved_attempt" : "unknown_event");
}
