import { BackButton } from "@/components/driver/BackButton";
import type { ReactNode } from "react";
import { PlateBadge } from "@/components/primitives/PlateBadge";
import type { CountryCode } from "@/types/domain";

/**
 * One-line header for driver task screens: back arrow, title, and (optionally)
 * the vehicle the task is about. Kept to a single row so the question the
 * driver has to answer is on screen without scrolling.
 */
export function FlowHeader({
  title, back = "/home", backLabel = "Back", plate, country, sub, right,
}: {
  title: string;
  back?: string;
  backLabel?: string;
  plate?: string;
  country?: CountryCode;
  /** Small grey line under the title — keep it to a few words. */
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className="flex items-center gap-2">
<BackButton fallback={back} label={backLabel} />
      <div className="flex-1 min-w-0">
        <h1 className="text-xl font-bold text-ink-900 leading-tight truncate">{title}</h1>
        {sub && <p className="text-xs text-ink-500 truncate">{sub}</p>}
      </div>
      {plate && country && <PlateBadge plate={plate} country={country} size="sm" />}
      {right}
    </header>
  );
}
