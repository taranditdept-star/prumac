"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { decidePasswordReset } from "@/actions/password-reset";

export function ResetDecisionButtons({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const go = (d: "approve" | "reject") =>
    start(async () => {
      const r = await decidePasswordReset(id, d);
      if ("error" in r) toast.error(r.error);
      else toast.success(d === "approve" ? "Approved — the driver can now choose a new password." : "Rejected.");
      router.refresh();
    });
  return (
    <div className="flex gap-2">
      <button type="button" disabled={pending} onClick={() => go("reject")} className="h-10 rounded-xl border border-ink-200 px-4 text-sm font-semibold text-ink-700 disabled:opacity-50">
        Reject
      </button>
      <button type="button" disabled={pending} onClick={() => go("approve")} className="h-10 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white disabled:opacity-50">
        Approve
      </button>
    </div>
  );
}
