# Account-local attempt protocol

[`attempt-protocol.v1.json`](attempt-protocol.v1.json) is a platform-neutral decision fixture. It references the complete `wifi-after-lunch` request in [`fixtures.v1.json`](fixtures.v1.json). All IDs and content are synthetic. [`concierge-inbox-contract.mjs`](../../scripts/concierge-inbox-contract.mjs) executes its decisions without network IO. It is a small contract reference, not production UI code or a replacement for SQL request validation.

## Inputs and decisions

`current` contains `{revision, wordsRevision, request}`. Both revisions are positive safe integers, monotonically increased by the client when the corresponding content changes. `review` contains `{revision, wordsRevision, serializerVersion, requestJSON, valid}`. `valid: true` means the complete request passed the client's v1 validator and was reviewed. It is trusted local validation evidence, never a server-provided authorization. The helper does not implement the full request schema.

Before review, normalize text to NFC, trim it according to the contract, and preserve explicit nulls. Do not silently normalize new edits after review. `requestJSON` is deterministic exact JSON of that normalized reviewed object. A send requires both revisions and the current exact JSON to match review, plus serializer/request version 1. Invalid review, missing/invalid revisions, unnormalized content, lossy JSON and stale versions cannot create a submit decision.

The frozen unresolved state is `{accountId, submissionId, revision, wordsRevision, serializerVersion, requestJSON, bodyJSON}`. Persist it atomically before executing a submit. `bodyJSON` has exactly `request` and `submission_id`; no account, review or draft metadata reaches the backend. Never regenerate it from the draft, even if the draft was edited, the process restarted or the serializer changed. Persisted-body integrity is checked against the frozen request and ID; this is consistency checking, not tamper-proof storage.

Every decision has `kind` and `visible`:

| Kind       | Exact additional fields                                | Meaning                                                                                                           |
| ---------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `hidden`   | None; `visible: false`                                 | Signed out or different account. Hide that owner's receipts and attempt. No IO.                                   |
| `idle`     | None; `visible: true`                                  | Sign-in/reconnect never sends or checks automatically.                                                            |
| `blocked`  | `reason` string; `visible: true`                       | No IO; preserve unresolved attempt and draft. Fixture specifies exact reasons.                                    |
| `check`    | `call: {name: "read_request_by_submission", bodyJSON}` | A fresh explicit Retry/Check action authorizes this read only.                                                    |
| `submit`   | `attempt`, `call: {name: "submit_request", bodyJSON}`  | Fresh explicit Send after valid review, or explicit retry after a genuine `404/PT404`. Persist attempt before IO. |
| `accepted` | `receipt`; `visible: true`                             | Matched receipt. Caller may clear the attempt and display success after HTTP 200.                                 |

Fixture cases default to the frozen unresolved state. `state: "fresh"` removes it. `account: "other"/"none"` changes account identity; `change` names the precise mutation implemented by the contract tests. Receipt cases start with the fixture ID/time and frozen request; the expected receipt ID is bound to `receiptId`. These are test transformations, not RPC fields.

`event: "send"` and `"retry"` are fresh explicit UI inputs, not auth/network lifecycle events. `event: "retry-missing"` requires `explicitAction: "retry"` and `{status: 404, code: "PT404"}` from that check. A port must bind this result to the same active retry interaction and owner, not restore an old retry authorization on reconnect/sign-in. Cancellation or account changes invalidate the interaction. A 401, 409, 5xx, unrelated 404 or payload mismatch cannot authorize a new send.

`event: "receipt"` is used only after HTTP 200. Require a valid receipt UUID, lowercase matching submission ID, contract version 1, UTC millisecond timestamp and exact frozen request. On read-by-ID or an already known receipt, also provide `expectedReceiptId`. A malformed ID or any ID/intent/version/request mismatch blocks success. A conflicting receipt is reconciliation evidence, not acceptance of the attempted payload.

## Independent JavaScript example

This uses fetch directly, not supabase-js. The request comes from the exact shared fixture, including every null. Review is bound to the same normalized object the person saw.

```js
import {
  exactJSON,
  decideAttempt,
} from "../../scripts/concierge-inbox-contract.mjs";

// At review completion, after full v1 validation:
const current = { revision: 3, wordsRevision: 2, request: reviewedRequest };
const review = {
  revision: 3,
  wordsRevision: 2,
  serializerVersion: 1,
  valid: true,
  requestJSON: exactJSON(reviewedRequest),
};

// Only inside the fresh explicit Send handler:
const decision = decideAttempt({
  accountId,
  event: "send",
  submissionId: crypto.randomUUID(),
  current,
  review,
});
if (decision.kind === "submit") {
  await persistAccountLocalAttempt(decision.attempt); // Must succeed first.
  const response = await fetch(`${previewUrl}/rest/v1/rpc/submit_request`, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Profile": "harbor_inbox_api",
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: decision.attempt.bodyJSON,
    cache: "no-store",
  });
  if (response.status === 200) {
    const accepted = decideAttempt({
      accountId,
      attempt: decision.attempt,
      event: "receipt",
      response: await response.json(),
    });
    // Only accepted.kind === "accepted" can clear the attempt/show success.
  }
}
```

`persistAccountLocalAttempt` and UI state handling are port responsibilities, not implemented here. Retry uses the **persisted** attempt: obtain a `check` decision on explicit Retry, POST its exact check body, and only on `404/PT404` in the same retry interaction obtain `retry-missing` with `explicitAction: "retry"`. Send its original `bodyJSON`. Neither lifecycle event creates IO.

## Independent Swift encoding example

This Foundation example builds the same request without omitting nil values. No JavaScript bridge or Supabase SDK is required.

```swift
import Foundation

let nilJSON = NSNull()
let reviewedRequest: [String: Any] = [
    "version": 1,
    "title": "Fix Wi-Fi that keeps dropping",
    "originalWords": "My Wi-Fi keeps dropping. Can someone come after lunch?",
    "what": "Get the Wi-Fi working reliably again",
    "where": [],
    "forWhom": ["kind": "self"],
    "timing": [
        "kind": "window",
        "window": ["kind": "rough", "period": "after_lunch"],
        "timeZone": nilJSON
    ],
    "tasks": [[
        "text": "Troubleshoot the Wi-Fi",
        "origin": "request",
        "group": nilJSON,
        "timing": nilJSON,
        "note": nilJSON
    ]],
    "providerPreference": nilJSON
]

// Normalize strings with precomposedStringWithCanonicalMapping before review.
// Bind the validated reviewed object to revision 3 and wordsRevision 2.
// Only the explicit Send handler creates this UUID and freezes these bytes.
let submissionId = UUID().uuidString.lowercased()
let requestData = try JSONSerialization.data(
    withJSONObject: reviewedRequest, options: [.sortedKeys, .withoutEscapingSlashes]
)
let bodyData = try JSONSerialization.data(
    withJSONObject: ["submission_id": submissionId, "request": reviewedRequest],
    options: [.sortedKeys, .withoutEscapingSlashes]
)
// Atomically persist accountId, ID, revisions, serializerVersion, requestData,
// and bodyData before sending. After restart/retry use persisted bodyData.

var call = URLRequest(url: previewURL.appendingPathComponent("rest/v1/rpc/submit_request"))
call.httpMethod = "POST"
call.cachePolicy = .reloadIgnoringLocalCacheData
call.setValue(publishableKey, forHTTPHeaderField: "apikey")
call.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
call.setValue("harbor_inbox_api", forHTTPHeaderField: "Content-Profile")
call.setValue("application/json", forHTTPHeaderField: "Content-Type")
call.setValue("application/json", forHTTPHeaderField: "Accept")
call.httpBody = bodyData // On retry: persisted frozen bodyData, never the edited draft.

let checkBody = try JSONSerialization.data(
    withJSONObject: ["submission_id": submissionId], options: [.sortedKeys]
)
// Explicit Retry first POSTs checkBody to read_request_by_submission.
// Only the same owner's active explicit retry + 404/PT404 permits bodyData again.
// A 200 receipt must pass the decision contract before clearing the attempt.
```

With `Encodable` models instead, use `encodeNil(forKey:)` for `group`, `timing`, `note`, `providerPreference` and every other nullable key; synthesized optional encoding omits nil. JSON object key ordering need not match another platform's bytes. Compare parsed exact JSON values (preserving array order, types and nulls), while retries use each platform's own frozen bytes.

## Exact wire example

For the fixture's fixed synthetic ID, submit body:

```json
{
  "submission_id": "7d4f3c1e-2b8a-4f6d-9c3e-1a2b3c4d5e6f",
  "request": {
    "version": 1,
    "title": "Fix Wi-Fi that keeps dropping",
    "originalWords": "My Wi-Fi keeps dropping. Can someone come after lunch?",
    "what": "Get the Wi-Fi working reliably again",
    "where": [],
    "forWhom": { "kind": "self" },
    "timing": {
      "kind": "window",
      "window": { "kind": "rough", "period": "after_lunch" },
      "timeZone": null
    },
    "tasks": [
      {
        "text": "Troubleshoot the Wi-Fi",
        "origin": "request",
        "group": null,
        "timing": null,
        "note": null
      }
    ],
    "providerPreference": null
  }
}
```

HTTP 200 submit response (synthetic example, not hosted evidence):

```json
{
  "receiptId": "4b0cb890-581e-4cb5-8913-b8623c85c776",
  "submissionId": "7d4f3c1e-2b8a-4f6d-9c3e-1a2b3c4d5e6f",
  "contractVersion": 1,
  "receivedAt": "2026-12-02T15:04:05.123Z",
  "request": {
    "version": 1,
    "title": "Fix Wi-Fi that keeps dropping",
    "originalWords": "My Wi-Fi keeps dropping. Can someone come after lunch?",
    "what": "Get the Wi-Fi working reliably again",
    "where": [],
    "forWhom": { "kind": "self" },
    "timing": {
      "kind": "window",
      "window": { "kind": "rough", "period": "after_lunch" },
      "timeZone": null
    },
    "tasks": [
      {
        "text": "Troubleshoot the Wi-Fi",
        "origin": "request",
        "group": null,
        "timing": null,
        "note": null
      }
    ],
    "providerPreference": null
  },
  "replayed": false
}
```

An identical retry returns exactly this receipt/time/request with `replayed: true`. A check POST body is `{"submission_id":"7d4f3c1e-2b8a-4f6d-9c3e-1a2b3c4d5e6f"}`. Its 200 response is exactly the receipt above **without** `replayed`; a missing intent returns HTTP 404:

```json
{ "code": "PT404", "message": "inbox.not_found", "details": null, "hint": null }
```

## Native port and pending verification

Port the fixture transformations and exact decision shapes to Swift using the same shared request JSON, positive revision checks, frozen `Data`, account ownership gating and receipt comparisons. Add native tests for every fixture case, process restart, cancelled/overlapping retry interactions, account switch during IO and explicit-null encoding. The Foundation example has not been compiled or run here. Neither these executable JavaScript contract checks nor the examples prove browser/native UI behavior, durable persistence or lifecycle correctness. Those integration/native tests remain pending.
