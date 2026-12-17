export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch("/api" + path, {
    method, cache: "no-store", headers: body === undefined ? undefined : {"content-type": "application/json"},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    const detail = typeof data.detail === "string" ? data.detail : Array.isArray(data.detail)
      ? data.detail.map((item: {field: string; message: string}) => item.field.replace(/^body\./, "") + " — " + item.message).join(". ")
      : "Request failed";
    throw new ApiError(response.status, detail);
  }
  return data as T;
}
export function time(value?: string | null) {
  return value ? new Date(value).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"}) : "—";
}
export function label(value: string) {
  const cleaned = value.replaceAll("_", " ");
  return cleaned[0]?.toUpperCase() + cleaned.slice(1);
}
