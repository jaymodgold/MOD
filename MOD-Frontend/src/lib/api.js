// Small fetch wrapper for the MOD Gold API. Sends the session cookie and
// throws an ApiError carrying the server's { code, message, details }.
export class ApiError extends Error {
  constructor(status, code, message, details, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.fields = fields ?? []; // [{ path, message }] for VALIDATION errors
  }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      // FormData (file uploads) goes as is; the browser sets the multipart header.
      headers: body === undefined || body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'network', null);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? 'UNKNOWN', err.message ?? res.statusText, err.details ?? null, err.fields);
  }
  return data;
}
