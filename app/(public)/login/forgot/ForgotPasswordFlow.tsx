"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2, KeyRound } from "lucide-react";
import { requestPasswordReset, checkPasswordReset, completePasswordReset } from "@/actions/password-reset";
import { HelpContact } from "@/components/driver/HelpContact";

// The raw secret token is kept ONLY here, on the driver's own phone.
const STORE_KEY = "prumac:pwReset";
const LAST_ID_KEY = "prumac:lastUsername";

interface Saved { token: string; code: string; expiresAt: string; driverId: string }
type Stage = "enter" | "waiting" | "choose" | "done" | "rejected" | "expired";

const input =
  "h-16 w-full rounded-2xl border border-ink-200 bg-ink-50/40 px-4 text-lg text-ink-900 focus:border-orange-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-orange-500/15";
const btn =
  "inline-flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-orange-500 text-lg font-bold text-white shadow-lg shadow-orange-500/30 disabled:opacity-60";

function load(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as Saved | null;
    if (s && new Date(s.expiresAt).getTime() > Date.now()) return s;
    localStorage.removeItem(STORE_KEY);
  } catch { /* ignore */ }
  return null;
}

export default function ForgotPasswordFlow() {
  const [stage, setStage] = useState<Stage>("enter");
  const [saved, setSaved] = useState<Saved | null>(null);
  const [driverId, setDriverId] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [busy, start] = useTransition();

  // Resume a request already made on this phone; otherwise prefill the ID.
  useEffect(() => {
    const s = load();
    if (s) { setSaved(s); setStage("waiting"); return; }
    try { setDriverId(localStorage.getItem(LAST_ID_KEY) ?? ""); } catch { /* ignore */ }
  }, []);

  const poll = useCallback(async (s: Saved) => {
    const { status } = await checkPasswordReset(s.token);
    if (status === "approved") setStage("choose");
    else if (status === "rejected") { localStorage.removeItem(STORE_KEY); setStage("rejected"); }
    else if (status === "expired" || status === "used" || new Date(s.expiresAt).getTime() < Date.now()) {
      localStorage.removeItem(STORE_KEY); setStage("expired");
    }
  }, []);

  useEffect(() => {
    if (stage !== "waiting" || !saved) return;
    void poll(saved);
    const id = setInterval(() => void poll(saved), 10_000);
    return () => clearInterval(id);
  }, [stage, saved, poll]);

  function submitId(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const r = await requestPasswordReset(driverId);
      if ("error" in r) { toast.error(r.error); return; }
      const s: Saved = { ...r, driverId: driverId.trim().toUpperCase() };
      localStorage.setItem(STORE_KEY, JSON.stringify(s));
      setSaved(s);
      setStage("waiting");
    });
  }

  function submitPw(e: React.FormEvent) {
    e.preventDefault();
    if (!saved) return;
    start(async () => {
      const r = await completePasswordReset(saved.token, pw, pw2);
      if ("error" in r) { toast.error(r.error); return; }
      localStorage.removeItem(STORE_KEY);
      try { localStorage.setItem(LAST_ID_KEY, saved.driverId); } catch { /* ignore */ }
      setStage("done");
    });
  }

  function restart() {
    localStorage.removeItem(STORE_KEY);
    setSaved(null); setPw(""); setPw2(""); setStage("enter");
  }

  return (
    <div className="w-full max-w-md rounded-[2rem] bg-white p-8 shadow-2xl shadow-indigo-950/15 ring-1 ring-ink-200/60">
      <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-50 text-orange-600">
        <KeyRound className="h-7 w-7" />
      </div>

      {stage === "enter" && (
        <form onSubmit={submitId} className="space-y-5">
          <h1 className="text-2xl font-extrabold text-ink-900">Forgot password?</h1>
          <p className="text-[15px] text-ink-500">Type your Driver ID. Your manager will approve the reset.</p>
          <input className={`${input} font-semibold uppercase`} value={driverId} onChange={(e) => setDriverId(e.target.value)}
            placeholder="PMD001" autoCapitalize="characters" autoCorrect="off" spellCheck={false} required aria-label="Driver ID" />
          <button type="submit" disabled={busy} className={btn}>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : "Continue"}
          </button>
        </form>
      )}

      {stage === "waiting" && saved && (
        <div className="space-y-5 text-center">
          <h1 className="text-2xl font-extrabold text-ink-900">Ask your manager to approve</h1>
          <p className="text-[15px] text-ink-500">Show or read this code to your manager:</p>
          <p className="font-plate text-6xl font-extrabold tracking-[0.3em] text-ink-900">{saved.code}</p>
          <p className="inline-flex items-center gap-2 text-sm text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Waiting for approval… keep this screen open
          </p>
          <button type="button" onClick={restart} className="block w-full text-sm font-semibold text-ink-500 underline">Start again</button>
        </div>
      )}

      {stage === "choose" && (
        <form onSubmit={submitPw} className="space-y-5">
          <h1 className="text-2xl font-extrabold text-ink-900">Choose a new password</h1>
          <p className="text-[15px] text-ink-500">At least 6 digits or letters. A 6-digit PIN is fine.</p>
          <div className="relative">
            <input className={`${input} pr-16`} type={show ? "text" : "password"} value={pw} onChange={(e) => setPw(e.target.value)}
              autoComplete="new-password" minLength={6} required aria-label="New password" placeholder="New password" />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"}
              className="absolute right-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center text-ink-500">
              {show ? <EyeOff className="h-6 w-6" /> : <Eye className="h-6 w-6" />}
            </button>
          </div>
          <input className={input} type={show ? "text" : "password"} value={pw2} onChange={(e) => setPw2(e.target.value)}
            autoComplete="new-password" minLength={6} required aria-label="Repeat new password" placeholder="Type it again" />
          <button type="submit" disabled={busy} className={btn}>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : "Save new password"}
          </button>
        </form>
      )}

      {stage === "done" && (
        <div className="space-y-5 text-center">
          <h1 className="text-2xl font-extrabold text-ink-900">Password changed</h1>
          <p className="text-[15px] text-ink-500">Sign in with your Driver ID and the new password.</p>
          <Link href="/login" className={btn}>Go to sign in</Link>
        </div>
      )}

      {(stage === "rejected" || stage === "expired") && (
        <div className="space-y-5 text-center">
          <h1 className="text-2xl font-extrabold text-ink-900">{stage === "rejected" ? "Request rejected" : "Request expired"}</h1>
          <p className="text-[15px] text-ink-500">Please speak to your manager, then try again.</p>
          <button type="button" onClick={restart} className={btn}>Try again</button>
        </div>
      )}

      <div className="mt-6 space-y-3 text-center">
        <Link href="/login" className="text-sm font-semibold text-orange-600 underline">Back to sign in</Link>
        <HelpContact />
      </div>
    </div>
  );
}
