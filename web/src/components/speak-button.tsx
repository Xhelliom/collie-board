import { Square, Volume2 } from "lucide-react";
import { useT } from "@/i18n";
import { toggleSpeak, useIsSpeaking } from "@/lib/speak";

/** A speaker beside an agent reply: tap reads it aloud, tap again stops. `text` is the reply's markdown. */
export function SpeakButton({ id, text }: { id: string; text: string }) {
  const t = useT();
  const on = useIsSpeaking(id);
  if (typeof speechSynthesis === "undefined" && !on) return null;
  return (
    <button
      type="button"
      onClick={() => void toggleSpeak(id, text, { code: t("speak.code"), table: t("speak.table") })}
      aria-label={on ? t("speak.stop") : t("speak.start")}
      aria-pressed={on}
      className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"
    >
      {on ? <Square className="size-3.5 fill-current" /> : <Volume2 className="size-4" />}
    </button>
  );
}
