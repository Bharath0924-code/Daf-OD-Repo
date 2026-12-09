import { NextRequest, NextResponse } from "next/server";
import {
  getAllDafabetSources,
  sanitizeSourcesForResponse,
  type FeedMode,
} from "@/lib/dafabetSources";

function isAuthorized(req: NextRequest): boolean {
  const expected = process.env.INGEST_SECRET?.trim();
  if (!expected) return false;
  const headerSecret = req.headers.get("x-ingest-secret")?.trim();
  const authHeader = req.headers.get("authorization")?.trim();
  const bearer = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;
  return headerSecret === expected || bearer === expected;
}

async function fetchSourceWithTimeout(url: string, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: {
        Accept: "application/json, text/plain, */*",
        "User-Agent": "Mozilla/5.0 (compatible; OvrlineFeedGateway/1.0)",
      },
    });
    const latencyMs = Date.now() - startedAt;
    const contentType = res.headers.get("content-type") || "";
    const text = await res.text();
    const trimmed = text.trimStart();
    const looksLikeHtml =
      contentType.includes("text/html") ||
      trimmed.startsWith("<!DOCTYPE") ||
      trimmed.startsWith("<html");

    if (!res.ok) {
      return {
        ok: false as const,
        status: res.status,
        latencyMs,
        reason: `HTTP_${res.status}`,
      };
    }
    if (looksLikeHtml) {
      return {
        ok: false as const,
        status: res.status,
        latencyMs,
        reason: "HTML_SHELL_REQUIRES_BROWSER_COLLECTOR",
      };
    }
    return {
      ok: true as const,
      status: res.status,
      latencyMs,
      bytes: text.length,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = (err as { name?: string })?.name === "AbortError";
    return {
      ok: false as const,
      status: 0,
      latencyMs,
      reason: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const modeRaw = (req.nextUrl.searchParams.get("mode") || "all").toLowerCase();
  const mode: FeedMode | "all" =
    modeRaw === "prematch" || modeRaw === "live" ? modeRaw : "all";
  const action = (req.nextUrl.searchParams.get("action") || "status").toLowerCase();

  const sources = getAllDafabetSources(mode);

  if (action === "urls") {
    return NextResponse.json({
      ok: true,
      mode,
      count: sources.length,
      sources: sources.map((s) => ({
        id: s.id,
        index: s.index,
        mode: s.mode,
        sport: s.sport,
        url: s.url,
      })),
    });
  }

  if (action === "probe") {
    const settled = await Promise.allSettled(
      sources.map(async (src) => {
        const res = await fetchSourceWithTimeout(src.url, 5000);
        return { id: src.id, mode: src.mode, sport: src.sport, ...res };
      })
    );

    const results = settled.map((r, idx) =>
      r.status === "fulfilled"
        ? {
            id: r.value.id,
            mode: r.value.mode,
            sport: r.value.sport,
            ok: r.value.ok,
            status: r.value.status,
            latencyMs: r.value.latencyMs,
            reason: r.value.ok ? undefined : r.value.reason,
            bytes: r.value.ok ? r.value.bytes : 0,
          }
        : {
            id: sources[idx]?.id,
            mode: sources[idx]?.mode,
            sport: sources[idx]?.sport,
            ok: false,
            status: 0,
            latencyMs: 0,
            reason: "UNEXPECTED_ERROR",
            bytes: 0,
          }
    );

    return NextResponse.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      mode,
      total: results.length,
      healthy: results.filter((r) => r.ok).length,
      results,
    });
  }

  return NextResponse.json({
    ok: true,
    mode,
    configuredCount: sources.length,
    prematchCount: sources.filter((s) => s.mode === "prematch").length,
    liveCount: sources.filter((s) => s.mode === "live").length,
    sources: sanitizeSourcesForResponse(sources),
  });
}
