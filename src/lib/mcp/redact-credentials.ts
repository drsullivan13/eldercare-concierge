// Office correspondence and upstream tool results can echo private credentials.
export function redactCredentials(text: string): string {
  return text.replace(
    /[a-f0-9]{64}|eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_(?:secret|publishable)_[\w-]+|hmt1\.[A-Za-z0-9_-]+/gi,
    "[redacted]",
  );
}
