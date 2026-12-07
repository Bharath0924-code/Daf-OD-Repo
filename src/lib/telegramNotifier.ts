export interface TelegramSignalPayload {
  signalKey: string;
  sport: string;
  league: string;
  fixture: string;
  marketKey: string;
  selection: string;
  odds: number;
  winningProbPct: number;
  winningChancesPct: number;
  edgePct: number;
  isLive: boolean;
}

const sentSignalCache = new Set<string>();

export async function dispatchTelegramSignal(payload: TelegramSignalPayload): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return false;
  if (sentSignalCache.has(payload.signalKey)) return false;

  sentSignalCache.add(payload.signalKey);

  const modeTag = payload.isLive ? "IN-PLAY MATCH" : "PRE-MATCH";
  const message = [
    `*OVRLINE MATCHED SIGNAL (${modeTag})*`,
    `*Sport:* ${payload.sport.toUpperCase()} — ${payload.league}`,
    `*Fixture:* ${payload.fixture}`,
    `*Market / Pick:* ${payload.marketKey} → *${payload.selection}* @ *${payload.odds.toFixed(2)}*`,
    `*Win Prob:* ${payload.winningProbPct.toFixed(1)}% | *Win Chances:* ${payload.winningChancesPct.toFixed(1)}% | *Edge:* +${payload.edgePct.toFixed(1)}%`,
  ].join("\n");

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "Markdown",
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      sentSignalCache.delete(payload.signalKey);
      return false;
    }
    return true;
  } catch {
    sentSignalCache.delete(payload.signalKey);
    return false;
  }
}
