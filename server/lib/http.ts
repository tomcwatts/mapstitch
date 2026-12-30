export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 12_000;

/** Errors are built from the status only: request URLs can contain an API key. */
export async function requestJson(
  fetchImpl: FetchLike,
  url: string,
  userAgent: string,
): Promise<any> {
  const response = await fetchImpl(url, {
    headers: { "User-Agent": userAgent, "Accept-Language": "en" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
