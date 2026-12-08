"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

/**
 * A back arrow that really goes BACK — to the exact screen (or question) the
 * driver was on before, the same as the phone's own back button. It used to be
 * a link to the home screen, which threw away where they had come from.
 *
 * `fallback` is only used when there is nothing to go back to, e.g. the app
 * was opened straight onto this screen from a notification.
 */
export function BackButton({
  fallback = "/home", label = "Back", variant = "icon", className = "",
}: {
  fallback?: string;
  label?: string;
  /** "icon": round arrow for headers. "text": arrow with the word Back. */
  variant?: "icon" | "text";
  className?: string;
}) {
  const router = useRouter();
  const goBack = () => {
    const nav = (window as unknown as { navigation?: { canGoBack?: boolean } }).navigation;
    const can = nav?.canGoBack ?? window.history.length > 1;
    if (can) window.history.back();
    else router.replace(fallback);
  };
  if (variant === "text") {
    return (
      <button
        type="button"
        onClick={goBack}
        className={`-ml-2 inline-flex items-center gap-1.5 h-10 px-2 rounded-full text-sm font-semibold text-ink-600 active:bg-ink-100 ${className}`}
      >
        <ArrowLeft className="h-4 w-4" /> {label}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={goBack}
      aria-label={label}
      className={`-ml-2 h-11 w-11 shrink-0 grid place-items-center rounded-full text-ink-700 active:bg-ink-100 ${className}`}
    >
      <ArrowLeft className="h-5 w-5" />
    </button>
  );
}
