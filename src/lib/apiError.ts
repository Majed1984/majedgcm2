export function apiError(data: { error?: unknown; requestId?: unknown } | undefined, fallback: string) {
  const message = typeof data?.error === "string" && data.error ? data.error : fallback;
  return typeof data?.requestId === "string" && data.requestId
    ? `${message} (Request ID: ${data.requestId})`
    : message;
}
