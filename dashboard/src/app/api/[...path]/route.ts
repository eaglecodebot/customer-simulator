import type {NextRequest} from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function proxy(request: NextRequest, {params}: {params: Promise<{path: string[]}>}) {
  const {path} = await params;
  if (!path.length || path.some(part => !/^[a-z0-9_.-]+$/i.test(part) || part === "." || part === "..") || path[0] === "device") {
    return Response.json({detail: "Endpoint unavailable"}, {status: 404});
  }
  const backend = process.env.BACKEND_INTERNAL_URL;
  if (!backend) return Response.json({detail: "Backend address is missing"}, {status: 503});
  const base = new URL(backend);
  const target = new URL("/v1/" + path.join("/") + request.nextUrl.search, base);
  const headers = new Headers();
  for (const key of ["origin", "cookie", "content-type", "accept"]) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }
  const write = request.method !== "GET";
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 150_000) return Response.json({detail: "Request too large"}, {status: 413});
  const body = write ? await request.arrayBuffer() : undefined;
  if (body && body.byteLength > 150_000) return Response.json({detail: "Request too large"}, {status: 413});
  try {
    const upstream = await fetch(target, {method: request.method, headers, body, cache: "no-store",
      redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(59000)])});
    const responseHeaders = new Headers({"Cache-Control": "no-store, no-transform"});
    for (const key of ["content-type", "content-disposition", "x-accel-buffering"]) {
      const value = upstream.headers.get(key);
      if (value) responseHeaders.set(key, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append("Set-Cookie", cookie);
    return new Response(upstream.body, {status: upstream.status, headers: responseHeaders});
  } catch {
    return Response.json({detail: "Backend unavailable"}, {status: 503});
  }
}

export {proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE};
