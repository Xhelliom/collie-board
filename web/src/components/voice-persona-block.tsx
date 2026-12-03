import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePendingConfirm } from "@/hooks/use-pending-confirm";
import { getLocale, useT } from "@/i18n";
import { apiRequest } from "@/lib/api";

// Who the live call's voice is, and what it remembers (bridge/voice-persona.ts). The voice writes here
// too, during a call: each save sends only its own piece.
const FIELDS = ["name", "speech", "answers", "more"] as const;
type Persona = Record<(typeof FIELDS)[number], string>;
interface VoiceSelf {
  persona: Persona;
  memory: string;
  drawers: { name: string; text: string }[];
  limits: Record<keyof Persona | "memory" | "drawer", number>;
}
type Save = (patch: { persona?: Persona | null; memory?: string; drawer?: { name: string; text: string } }) => void;

const URL_ = "/api/voice/persona";
const field = "w-full rounded-md border bg-background px-3 py-2 text-sm";

/** How full a note is: the cap is what makes the voice condense, so it is drawn. */
function Fill({ used, max }: { used: number; max: number }) {
  return (
    <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full bg-primary transition-[width] duration-200 ease-out motion-reduce:transition-none" style={{ width: `${Math.min(100, (100 * used) / max)}%` }} />
    </span>
  );
}

/** Two taps to erase: the second one is asked on the button itself. */
function EraseButton({ label, disabled, onErase }: { label: string; disabled: boolean; onErase: () => void }) {
  const t = useT();
  const { pending, confirm } = usePendingConfirm();
  return (
    <Button type="button" size="sm" variant={pending ? "destructive" : "outline"} disabled={disabled} onClick={() => confirm("erase") && onErase()}>
      {pending ? t("settings.persona.again") : label}
    </Button>
  );
}

// Keyed by its stored text where it is used, so what the bridge answers replaces the draft.
function Note({ label, stored, max, disabled, erase, onSave }: { label: string; stored: string; max: number; disabled: boolean; erase: string; onSave: (text: string) => void }) {
  const t = useT();
  const [text, setText] = useState(stored);
  return (
    <div className="space-y-2">
      <textarea aria-label={label} value={text} disabled={disabled} maxLength={max} rows={4} onChange={(e) => setText(e.target.value)} className={field} />
      <Fill used={text.length} max={max} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-muted-foreground tabular-nums">{t("settings.persona.used", { n: text.length.toLocaleString(getLocale()), max: max.toLocaleString(getLocale()) })}</span>
        {stored && <EraseButton label={erase} disabled={disabled} onErase={() => onSave("")} />}
        <Button size="sm" variant="outline" disabled={disabled || !text.trim() || text.trim() === stored} onClick={() => onSave(text)}>
          {t("settings.dictation.keySave")}
        </Button>
      </div>
    </div>
  );
}

function PersonaForm({ stored, limits, disabled, save }: { stored: Persona; limits: VoiceSelf["limits"]; disabled: boolean; save: Save }) {
  const t = useT();
  const [draft, setDraft] = useState(stored);
  const defined = FIELDS.some((k) => stored[k]);
  return (
    <form
      className="space-y-3 border-t p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save({ persona: draft });
      }}
    >
      <div className="text-sm">
        <h3 className="font-medium">{t("settings.persona.title")}</h3>
        <p className="text-muted-foreground">{t(defined ? "settings.persona.hint" : "settings.persona.empty")}</p>
      </div>
      {FIELDS.map((k) => {
        const props = { value: draft[k], disabled, maxLength: limits[k], placeholder: t(`settings.persona.${k}Example`), className: field };
        const set = (v: string) => setDraft({ ...draft, [k]: v });
        return (
          <label key={k} className="block space-y-1 text-sm">
            <span>{t(`settings.persona.${k}`)}</span>
            {k === "name" ? <input {...props} autoComplete="off" onChange={(e) => set(e.target.value)} /> : <textarea {...props} rows={2} onChange={(e) => set(e.target.value)} />}
          </label>
        );
      })}
      <div className="flex flex-wrap justify-end gap-2">
        {defined && <EraseButton label={t("settings.persona.reset")} disabled={disabled} onErase={() => save({ persona: null })} />}
        <Button type="submit" size="sm" disabled={disabled || FIELDS.every((k) => draft[k].trim() === stored[k])}>
          {t("settings.dictation.keySave")}
        </Button>
      </div>
    </form>
  );
}

export function VoicePersonaBlock({ readOnly }: { readOnly: boolean }) {
  const t = useT();
  const [self, setSelf] = useState<VoiceSelf | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => void apiRequest<VoiceSelf>(URL_).then(setSelf, () => setFailed(true)), []);
  const save: Save = (patch) =>
    void apiRequest<VoiceSelf>(URL_, { method: "POST", body: JSON.stringify(patch) }).then(
      (r) => (setSelf(r), setFailed(false)),
      () => setFailed(true),
    );
  const error = failed && <p role="alert" className="px-4 pb-4 text-sm text-destructive">{t("settings.persona.failed")}</p>;
  if (!self) return error;
  return (
    <>
      <PersonaForm key={JSON.stringify(self.persona)} stored={self.persona} limits={self.limits} disabled={readOnly} save={save} />
      <div className="space-y-3 border-t p-4">
        <div className="text-sm">
          <h3 className="font-medium">{t("settings.persona.memory")}</h3>
          <p className="text-muted-foreground">{t("settings.persona.memoryHint")}</p>
        </div>
        <Note key={self.memory} label={t("settings.persona.memory")} stored={self.memory} max={self.limits.memory} disabled={readOnly} erase={t("settings.persona.clear")} onSave={(memory) => save({ memory })} />
        <div className="pt-2 text-sm">
          <h4 className="font-medium">{t("settings.persona.drawers")}</h4>
          <p className="text-muted-foreground">{t(self.drawers.length ? "settings.persona.drawersHint" : "settings.persona.drawersEmpty")}</p>
        </div>
        {self.drawers.length > 0 && (
          <ul className="divide-y rounded-md border">
            {self.drawers.map((d) => (
              <li key={d.name}>
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                    <span className="w-16 shrink-0 group-open:invisible">
                      <Fill used={d.text.length} max={self.limits.drawer} />
                    </span>
                    <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                  </summary>
                  <div className="px-3 pb-3">
                    <Note key={d.text} label={d.name} stored={d.text} max={self.limits.drawer} disabled={readOnly} erase={t("settings.persona.delete")} onSave={(text) => save({ drawer: { name: d.name, text } })} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error}
    </>
  );
}
