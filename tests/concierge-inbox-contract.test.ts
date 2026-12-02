import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  decideAttempt,
  exactJSON,
  freezeAttempt,
} from "../scripts/concierge-inbox-contract.mjs";

type Request = {
  version: number;
  originalWords: string;
  title: string;
  [key: string]: unknown;
};
type Case = {
  name: string;
  state?: string;
  event: string;
  account?: string;
  change?: string;
  explicitAction?: string;
  response?: object;
  expected: { kind: string; visible: boolean; reason?: string };
};
const protocol: {
  requestFixture: string;
  accountId: string;
  otherAccountId: string;
  submissionId: string;
  receiptId: string;
  receivedAt: string;
  revision: number;
  wordsRevision: number;
  cases: Case[];
} = JSON.parse(
  readFileSync("docs/concierge-inbox/attempt-protocol.v1.json", "utf8"),
);
const fixtures: { valid: { name: string; request: Request }[] } = JSON.parse(
  readFileSync("docs/concierge-inbox/fixtures.v1.json", "utf8"),
);
function context() {
  const request = structuredClone(
    fixtures.valid.find((f) => f.name === protocol.requestFixture)!.request,
  );
  const current = {
    revision: protocol.revision,
    wordsRevision: protocol.wordsRevision,
    request,
  };
  const review = {
    ...current,
    request: undefined,
    requestJSON: exactJSON(request),
    valid: true,
    serializerVersion: 1,
  };
  const input = {
    accountId: protocol.accountId,
    submissionId: protocol.submissionId,
    current,
    review,
  };
  return { ...input, attempt: freezeAttempt(input) };
}

for (const c of protocol.cases) {
  test(`attempt contract: ${c.name}`, () => {
    const base = context();
    let attempt = c.state === "fresh" ? undefined : base.attempt;
    const response = {
      receiptId: protocol.receiptId,
      submissionId: protocol.submissionId,
      contractVersion: 1,
      receivedAt: protocol.receivedAt,
      request: structuredClone(base.current.request),
    };
    switch (c.change) {
      case "wordsRevision":
        base.current.wordsRevision++;
        break;
      case "revision":
        base.current.revision++;
        break;
      case "words":
        base.current.request.originalWords = "Changed words";
        break;
      case "invalidRevision":
        base.current.revision = 0;
        break;
      case "invalidReview":
        base.review.valid = false;
        break;
      case "serializer":
        base.review.serializerVersion = 0;
        break;
      case "version":
        base.current.request.version = 0;
        break;
      case "receiptId":
        response.receiptId = protocol.submissionId;
        break;
      case "malformedReceiptId":
        response.receiptId = "not-a-uuid";
        break;
      case "submissionId":
        response.submissionId = protocol.receiptId;
        break;
      case "contractVersion":
        response.contractVersion = 2;
        break;
      case "receiptRequest":
        response.request.title = "Different receipt";
        break;
      case "attemptBody":
        attempt = { ...base.attempt, bodyJSON: "{}" };
        break;
    }
    const decision = decideAttempt({
      ...base,
      attempt,
      accountId:
        c.account === "other"
          ? protocol.otherAccountId
          : c.account === "none"
            ? null
            : protocol.accountId,
      event: c.event,
      explicitAction: c.explicitAction,
      response: c.response ?? response,
      expectedReceiptId: protocol.receiptId,
    });
    const shape = {
      kind: decision.kind,
      visible: decision.visible,
      ...("reason" in decision ? { reason: decision.reason } : {}),
    };
    assert.deepEqual(shape, c.expected);
    if (decision.kind === "submit") {
      assert.ok("call" in decision && decision.call);
      assert.equal(decision.call.name, "submit_request");
      assert.equal(decision.call.bodyJSON, base.attempt.bodyJSON);
      const body = JSON.parse(decision.call.bodyJSON);
      assert.deepEqual(Object.keys(body).sort(), ["request", "submission_id"]);
      assert.equal(body.submission_id, protocol.submissionId);
      assert.deepEqual(body.request, JSON.parse(base.attempt.requestJSON));
    } else if (decision.kind === "check") {
      assert.ok("call" in decision && decision.call);
      assert.deepEqual(decision.call, {
        name: "read_request_by_submission",
        bodyJSON: exactJSON({ submission_id: protocol.submissionId }),
      });
    } else {
      assert.ok(
        !("call" in decision),
        "blocked/hidden/idle/accepted must not generate network IO",
      );
      if (decision.kind === "accepted") {
        assert.ok("receipt" in decision);
        assert.deepEqual(decision.receipt, response);
      }
    }
  });
}

test("retry after local edits uses the persisted exact body and stable UUID", () => {
  const base = context();
  const persisted = JSON.parse(JSON.stringify(base.attempt));
  base.current.request.originalWords = "Edited after the uncertain send";
  base.current.revision++;
  const decision = decideAttempt({
    ...base,
    attempt: persisted,
    event: "retry-missing",
    explicitAction: "retry",
    response: { status: 404, code: "PT404" },
  });
  assert.equal(decision.kind, "submit");
  assert.ok("call" in decision && decision.call);
  assert.equal(decision.call.bodyJSON, persisted.bodyJSON);
  assert.equal(
    JSON.parse(decision.call.bodyJSON).request.originalWords,
    JSON.parse(persisted.requestJSON).originalWords,
  );
  assert.ok(Object.isFrozen(base.attempt));
});

test("exact JSON preserves nulls and array order and refuses lossy or non-NFC inputs", () => {
  assert.equal(
    exactJSON({ z: [null, "é"], a: null }),
    '{"a":null,"z":[null,"é"]}',
  );
  for (const value of [
    { a: undefined },
    { a: NaN },
    [undefined],
    new Date(),
    { a: "e\u0301" },
    Array(2),
  ])
    assert.throws(() => exactJSON(value));
  const base = context();
  base.current.request.originalWords = "e\u0301";
  assert.equal(
    decideAttempt({ ...base, attempt: undefined, event: "send" }).kind,
    "blocked",
  );
});

test("a non-explicit or non-not-found check outcome cannot authorize a resend", () => {
  const base = context();
  for (const response of [
    { status: 401, code: "PT401" },
    { status: 404, code: "PGRST202" },
    { status: 500, code: "PGRST300" },
  ]) {
    const decision = decideAttempt({
      ...base,
      event: "retry-missing",
      explicitAction: "retry",
      response,
    });
    assert.equal(decision.kind, "blocked");
    assert.ok(!("call" in decision));
  }
});
