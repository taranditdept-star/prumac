"use client";

import { Phone, MessageCircle } from "lucide-react";
import { useDriverLang } from "@/lib/i18n/driver";
import { HELP_PHONE_DISPLAY, HELP_TEL, HELP_WHATSAPP } from "@/lib/i18n/driver-dict";

/** "Need help? Call or WhatsApp Micaiah" — compact line or full card. */
export function HelpContact({ variant = "line" }: { variant?: "line" | "card" }) {
  const { t } = useDriverLang();
  if (variant === "line") {
    return (
      <p className="text-center text-[13px] text-ink-500">
        {t("needHelp")} –{" "}
        <a href={HELP_TEL} className="font-bold text-orange-600 underline">{HELP_PHONE_DISPLAY}</a>{" "}
        · <a href={HELP_WHATSAPP} target="_blank" rel="noopener noreferrer" className="font-bold text-emerald-600 underline">WhatsApp</a>
      </p>
    );
  }
  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4">
      <p className="text-sm font-bold text-ink-900">{t("needHelp")}</p>
      <p className="mt-0.5 font-plate text-sm text-ink-600">{HELP_PHONE_DISPLAY}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <a href={HELP_TEL} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-orange-500 font-bold text-white">
          <Phone className="h-4 w-4" /> {t("call")}
        </a>
        <a href={HELP_WHATSAPP} target="_blank" rel="noopener noreferrer" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-emerald-500 font-bold text-white">
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </a>
      </div>
    </div>
  );
}

/** EN | SN toggle. */
export function LangToggle() {
  const { lang, setLang, t } = useDriverLang();
  return (
    <div className="inline-flex items-center gap-2" aria-label={t("language")}>
      <div className="inline-flex rounded-xl bg-ink-100 p-1 text-xs font-bold">
        {(["en", "sn"] as const).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            aria-pressed={lang === l}
            className={`h-8 min-w-10 rounded-lg px-2 ${lang === l ? "bg-white text-orange-600 shadow" : "text-ink-500"}`}
          >
            {l.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );
}
