import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body?.action === "ping" ? "ping" : "push";
    const textPayload =
      typeof body?.text === "string" && body.text.trim().length > 0
        ? body.text.trim()
        : "Dream Quantum Terminal: Bot test ping OK.";

    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!token || !chatId) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          message:
            "Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in environment variables.",
        },
        { status: 400 }
      );
    }

    const message =
      action === "ping"
        ? "Dream Quantum Terminal: Bot ping OK."
        : textPayload.slice(0, 4000);

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        disable_web_page_preview: true,
      }),
    });

    const tgJson = await tgRes.json();
    if (!tgRes.ok || !tgJson?.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          message: tgJson?.description || "Telegram API rejected message.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      message:
        action === "ping"
          ? "Telegram ping sent successfully."
          : "12H/24H signals pushed to Telegram.",
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, message: err?.message || "Failed to reach Telegram API." },
      { status: 500 }
    );
  }
}
