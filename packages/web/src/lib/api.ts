import { mergeCoachResponse, toCoachRequest, type CoachReport, type CoachResponse, type MatchData } from "@r6coach/core";

const API = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

export async function fetchCoach(report: CoachReport, signal?: AbortSignal): Promise<CoachReport> {
  const res = await fetch(`${API}/api/coach`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(toCoachRequest(report)),
    signal,
  });
  if (!res.ok) {
    const msg = await res.json().catch(() => ({}));
    throw new Error((msg as { error?: string }).error ?? `Coach API error ${res.status}`);
  }
  const data = (await res.json()) as CoachResponse & { model?: string };
  return mergeCoachResponse(report, data, data.model);
}

export interface Bundle {
  v: 1;
  report: CoachReport;
  match: MatchData;
}

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

/**
 * Decodes a gzip-compressed JSON body. Some hosts serve .gz files with
 * `Content-Encoding: gzip`, in which case the browser has already inflated it.
 */
async function readGzipJson<T>(res: Response): Promise<T> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes)) as T;
  const ds = new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  const text = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).text();
  return JSON.parse(text) as T;
}

export async function shareBundle(bundle: Bundle): Promise<string> {
  const res = await fetch(`${API}/api/reports`, { method: "POST", body: await gzip(JSON.stringify(bundle)) });
  if (!res.ok) throw new Error(`Could not save report (${res.status})`);
  const { id } = (await res.json()) as { id: string };
  return id;
}

export async function loadBundle(id: string): Promise<Bundle> {
  const res = await fetch(`${API}/api/reports/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(res.status === 404 ? "This report doesn't exist or has expired." : `Could not load report (${res.status})`);
  return readGzipJson<Bundle>(res);
}

export async function loadDemo(): Promise<Bundle> {
  const res = await fetch("/demo.json.gz");
  if (!res.ok) throw new Error("Demo not available");
  return readGzipJson<Bundle>(res);
}
