import { getSupabaseBrowserClient } from "@/lib/supabase";
import { filterRowsByDateRange, type ExportDateRange } from "@/lib/exportWorkbook";

function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row).forEach((k) => set.add(k));
      return set;
    }, new Set<string>())
  );
  const escapeCell = (val: unknown): string => {
    if (val === null || val === undefined) return "";
    const str = typeof val === "object" ? JSON.stringify(val) : String(val);
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };
  const lines = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h])).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}

function triggerDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function buildRangeSuffix(range?: ExportDateRange): string {
  const from = range?.fromDate?.trim() || "";
  const to = range?.toDate?.trim() || "";
  const stamp = new Date().toISOString().slice(0, 10);
  if (from && to) return `${from}_to_${to}`;
  if (from) return `from_${from}`;
  if (to) return `to_${to}`;
  return stamp;
}

export async function downloadOddsHistoryCsv(range?: ExportDateRange): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from("prematch_totals")
    .select("*")
    .order("fetched_at", { ascending: false })
    .limit(10000);

  if (error) throw error;
  const rows = filterRowsByDateRange((data ?? []) as Record<string, unknown>[], range, [
    "fetched_at",
    "commence_time",
    "match_date",
  ]);
  const suffix = buildRangeSuffix(range);
  triggerDownload(`dafabet_odds_history_${suffix}.csv`, toCsv(rows));
  return rows.length;
}

export async function downloadSettledResultsCsv(range?: ExportDateRange): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from("graded_line_outcomes")
    .select("*")
    .order("graded_at", { ascending: false })
    .limit(10000);

  if (error) throw error;
  const rows = filterRowsByDateRange((data ?? []) as Record<string, unknown>[], range, [
    "graded_at",
    "commence_time",
    "match_date",
  ]);
  const suffix = buildRangeSuffix(range);
  triggerDownload(`dafabet_match_results_${suffix}.csv`, toCsv(rows));
  return rows.length;
}
