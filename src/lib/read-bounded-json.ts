export class PayloadTooLarge extends Error {}

export async function readBoundedJson(
  { body, headers }: Request | Response,
  maxBytes: number,
  { fatal = false, signal }: { fatal?: boolean; signal?: AbortSignal } = {},
): Promise<unknown> {
  if (Number(headers.get("content-length")) > maxBytes) {
    void body?.cancel().catch(() => {});
    throw new PayloadTooLarge();
  }
  if (!body) throw new SyntaxError("Missing JSON body");
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal });
  const cancel = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  let size = 0;
  let text = "";
  try {
    signal?.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new PayloadTooLarge();
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
