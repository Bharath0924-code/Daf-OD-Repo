"use client";

import React, { useState } from "react";

export type SubscriptionTier = "STARTER_49" | "PRO_99";

export function SubscriptionModal({
  open,
  currentTier,
  onSelectTier,
  onClose,
}: {
  open: boolean;
  currentTier: SubscriptionTier;
  onSelectTier: (tier: SubscriptionTier) => void;
  onClose: () => void;
}) {
  const [billingCycle, setBillingCycle] = useState<"MONTHLY" | "ANNUAL">("MONTHLY");

  if (!open) return null;

  const starterPrice = billingCycle === "MONTHLY" ? "$49" : "$39";
  const proPrice = billingCycle === "MONTHLY" ? "$99" : "$79";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 font-sans">
      <div className="w-full max-w-2xl rounded-2xl bg-white border border-[#cbd5e1] shadow-2xl overflow-hidden text-neutral-900">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-[#0b1118] text-white border-b border-amber-400/30">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-widest text-amber-400">
              Ovrline Terminal SaaS Licensing
            </div>
            <h2 className="text-base font-extrabold tracking-tight mt-0.5">
              Choose Your Analytics &amp; Execution Tier
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition cursor-pointer"
          >
            Close
          </button>
        </div>

        {/* Billing Cycle Switch */}
        <div className="px-5 pt-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-neutral-600">
            Transparent subscription pricing built for sharp quantitative execution.
          </div>
          <div className="inline-flex items-center rounded-xl bg-[#eef2f6] border border-[#cbd5e1] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setBillingCycle("MONTHLY")}
              className={`h-7 px-3 rounded-lg transition cursor-pointer ${
                billingCycle === "MONTHLY" ? "bg-neutral-900 text-white" : "text-neutral-700"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("ANNUAL")}
              className={`h-7 px-3 rounded-lg transition cursor-pointer ${
                billingCycle === "ANNUAL" ? "bg-neutral-900 text-white" : "text-neutral-700"
              }`}
            >
              Annual (Save 20%)
            </button>
          </div>
        </div>

        {/* Two-Tier Cards */}
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Starter $49 */}
          <div
            className={`rounded-2xl border p-4 flex flex-col justify-between transition ${
              currentTier === "STARTER_49"
                ? "border-neutral-900 bg-[#f8fafc] ring-1 ring-neutral-900"
                : "border-[#cbd5e1] bg-white"
            }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-neutral-700">
                  Starter
                </span>
                {currentTier === "STARTER_49" && (
                  <span className="px-2 py-0.5 rounded-full bg-neutral-900 text-white text-[10px] font-mono font-bold">
                    ACTIVE
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-baseline gap-1">
                <span className="text-2xl font-mono font-extrabold text-neutral-950">
                  {starterPrice}
                </span>
                <span className="text-xs text-neutral-500">/ month</span>
              </div>
              <p className="text-xs text-neutral-600 mt-1.5">
                Core pre-match board, line movement visibility, and graded settlement history.
              </p>
              <ul className="mt-3 space-y-1.5 text-xs text-neutral-800">
                <li>• Multi-sport Day Board &amp; live score tracker</li>
                <li>• Standard 60s market sync &amp; steam indicators</li>
                <li>• Graded outcomes &amp; flat-unit ROI ledger</li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => {
                onSelectTier("STARTER_49");
                onClose();
              }}
              className="mt-4 w-full h-9 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] text-xs font-bold text-neutral-900 transition cursor-pointer"
            >
              {currentTier === "STARTER_49" ? "Current Plan: Starter ($49)" : "Switch to Starter ($49/mo)"}
            </button>
          </div>

          {/* Pro Terminal $99 */}
          <div
            className={`rounded-2xl border p-4 flex flex-col justify-between transition ${
              currentTier === "PRO_99"
                ? "border-amber-500 bg-[#0b1118] text-white ring-1 ring-amber-400"
                : "border-amber-400/70 bg-[#0b1118] text-white"
            }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-amber-400">
                  Pro Terminal
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/50 text-amber-300 text-[10px] font-mono font-bold">
                  {currentTier === "PRO_99" ? "ACTIVE PRO" : "RECOMMENDED"}
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-1">
                <span className="text-2xl font-mono font-extrabold text-white">
                  {proPrice}
                </span>
                <span className="text-xs text-amber-200/70">/ month</span>
              </div>
              <p className="text-xs text-slate-300 mt-1.5">
                Full sharp analytics suite with CLV benchmarking, multi-market filters, and 12H/24H signal export.
              </p>
              <ul className="mt-3 space-y-1.5 text-xs text-slate-100">
                <li>• Everything in Starter ($49/mo)</li>
                <li>• Automated Closing Line Value (CLV %) &amp; beat-close analytics</li>
                <li>• Full multi-market taxonomy (1X2, BTTS, Sets, Innings, Totals)</li>
                <li>• One-click 12H/24H signal export &amp; Pulse market tape</li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => {
                onSelectTier("PRO_99");
                onClose();
              }}
              className="mt-4 w-full h-9 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0b1118] text-xs font-extrabold transition cursor-pointer"
            >
              {currentTier === "PRO_99" ? "Active: Pro Terminal ($99)" : "Upgrade to Pro Terminal ($99/mo)"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
