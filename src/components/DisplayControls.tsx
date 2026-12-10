"use client";

import { useEffect, useState } from "react";

type ThemeMode = "dark" | "light";
type FontScale = "tiny" | "small" | "normal";

const FONT_PX: Record<FontScale, string> = {
  tiny: "10.25px",
  small: "13.5px",
  normal: "15.5px",
};

function normalizeScale(raw: string | null): FontScale {
  if (raw === "tiny" || raw === "ultra") return "tiny";
  if (raw === "small") return "small";
  return "normal";
}

export default function DisplayControls() {
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [fontScale, setFontScale] = useState<FontScale>("normal");

  useEffect(() => {
    try {
      const savedTheme = (localStorage.getItem("ovrline_theme") as ThemeMode) || "dark";
      const nextScale = normalizeScale(localStorage.getItem("ovrline_font_scale"));
      setTheme(savedTheme);
      setFontScale(nextScale);
      localStorage.setItem("ovrline_font_scale", nextScale);
      document.documentElement.classList.toggle("ovrline-light", savedTheme === "light");
      document.documentElement.style.fontSize = FONT_PX[nextScale];
    } catch {
      document.documentElement.style.fontSize = FONT_PX.normal;
    }
  }, []);

  const updateTheme = (next: ThemeMode) => {
    setTheme(next);
    document.documentElement.classList.toggle("ovrline-light", next === "light");
    try {
      localStorage.setItem("ovrline_theme", next);
    } catch {
      // Ignore storage errors
    }
  };

  const updateScale = (next: FontScale) => {
    setFontScale(next);
    document.documentElement.style.fontSize = FONT_PX[next];
    try {
      localStorage.setItem("ovrline_font_scale", next);
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <div className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
      <div
        className="inline-flex items-end rounded-md border border-zinc-800 bg-zinc-900/90 p-0.5 gap-0.5"
        role="group"
        aria-label="Font size"
      >
        {(
          [
            { id: "tiny", textClass: "text-[11px] leading-none", title: "Tiny text (11.5px)" },
            { id: "small", textClass: "text-[13px] leading-none", title: "Small text (13.5px)" },
            { id: "normal", textClass: "text-[15.5px] leading-none", title: "Standard text (15.5px)" },
          ] as { id: FontScale; textClass: string; title: string }[]
        ).map((item) => {
          const active = fontScale === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => updateScale(item.id)}
              title={item.title}
              className={`h-6 px-2 inline-flex items-center justify-center rounded font-sans font-bold whitespace-nowrap transition cursor-pointer ${item.textClass} ${
                active
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              A
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => updateTheme(theme === "dark" ? "light" : "dark")}
        title={theme === "dark" ? "Switch to Lite Mode" : "Switch to Dark Mode"}
        className="h-7 inline-flex items-center gap-1 px-2.5 rounded-md border border-zinc-800 bg-zinc-900/90 text-zinc-300 hover:border-zinc-700 hover:text-white text-xs font-semibold whitespace-nowrap transition cursor-pointer"
      >
        <span>{theme === "dark" ? "☀️" : "🌙"}</span>
        <span>{theme === "dark" ? "Lite" : "Dark"}</span>
      </button>
    </div>
  );
}