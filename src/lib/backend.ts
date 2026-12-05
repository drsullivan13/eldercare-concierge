export function backendOrigin() {
  const value = process.env.HARBOR_BACKEND_URL;
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback =
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname);
    return (url.protocol === "https:" || loopback) && value === url.origin
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
