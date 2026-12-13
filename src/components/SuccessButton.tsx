"use client";

import { useFormStatus } from "react-dom";

/** Abschliessen als Erfolg; loest den Looping am Himmel aus. */
export function SuccessButton({ label = "Erfolgreich abgeschlossen" }: { label?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={() => window.dispatchEvent(new Event("cockpit:celebrate"))}
      className="btn w-full border-green bg-green text-white disabled:opacity-60"
    >
      {pending ? "Speichere…" : `🏆 ${label}`}
    </button>
  );
}
