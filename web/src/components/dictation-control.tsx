import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Mic, Play, Square, Trash2 } from "lucide-react";

import { Switch } from "@/components/ui/switch";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { VoicePersonaBlock } from "@/components/voice-persona-block";
import { getLocale, useT } from "@/i18n";
import { apiRequest } from "@/lib/api";
import { PAUSE_CHOICES, setDictationPrefs, STOP_CHOICES, useDictationPrefs } from "@/lib/dictation-vad";
import { previewVoice, setSpeechPrefs, useIsPreparing, useIsSpeaking, useSpeechPrefs } from "@/lib/speak";
import { isReadOnly, type DeviceAuth } from "@/lib/types";

// Settings → Dictation: the whisper.cpp models. Nothing is fetched on its own — a download is this
// card's button, and until a model is present the mic button stays hidden (bridge/transcribe.ts).
interface Model {
  name: string;
  mb: number;
  present: boolean;
  deletable: boolean;
  downloading: boolean;
  progress: number | null;
}
const POLL_MS = 1500;
interface OpenAi {
  enabled: boolean;
  keyConfigured: boolean;
  voice: string;
  voices: string[];
  liveVoice: string;
  liveVoices: { id: string; lang?: string }[];
  liveCapMin: number;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function ListenButton({ kind, voice, disabled, onResult }: { kind: "live" | "tts"; voice: string; disabled: boolean; onResult: (ok: boolean) => void }) {
  const t = useT();
  const active = useIsSpeaking(`voice:${kind}:${voice}`);
  const preparing = useIsPreparing(`voice:${kind}:${voice}`);
  const label = t(active ? "settings.voice.stop" : "settings.voice.listen", { voice: capital(voice) });
  return (
    <Button size="icon" variant={active ? "default" : "outline"} className="shrink-0 rounded-full" disabled={disabled} aria-label={label} title={label} aria-busy={preparing} onClick={() => void previewVoice(kind, voice).then(onResult)}>
      {preparing ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : active ? <Square className="size-3.5 fill-current" /> : <Play className="size-4 fill-current" />}
    </Button>
  );
}

// The live call's voice. French ones, the default and the chosen one stay in sight; the rest of the catalogue folds.
function LiveVoiceBlock({ state, disabled, onPick }: { state: OpenAi; disabled: boolean; onPick: (voice: string) => void }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  // Decided once per mount from the stored choice, so a pick never makes a row jump out from under the thumb.
  const [pinned] = useState(state.liveVoice);
  const shown = (v: { id: string; lang?: string }) => v.lang === "fr" || v.id === "marin" || v.id === pinned;
  const languages = new Intl.DisplayNames([getLocale()], { type: "language" });
  const row = (v: { id: string; lang?: string }) => (
    <li key={v.id} className="flex items-center gap-3">
      <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
        <input type="radio" name="live-voice" value={v.id} checked={state.liveVoice === v.id} disabled={disabled} onChange={() => onPick(v.id)} className="size-4 shrink-0 accent-primary" />
        <span className="min-w-0">
          <span className={state.liveVoice === v.id ? "font-medium" : undefined}>{capital(v.id)}</span>
          {v.lang && <span className="block text-xs text-muted-foreground">{capital(languages.of(v.lang) ?? v.lang)}</span>}
        </span>
      </label>
      <ListenButton kind="live" voice={v.id} disabled={disabled} onResult={(ok) => setFailed(!ok)} />
    </li>
  );
  const rest = state.liveVoices.filter((v) => !shown(v));
  return (
    <fieldset className="border-t p-4">
      <legend className="float-left w-full text-sm font-medium">{t("settings.voice.live")}</legend>
      <p className="clear-left text-sm text-muted-foreground">{t("settings.voice.liveHint")}</p>
      {failed && <p role="alert" className="text-sm text-destructive">{t("settings.voice.failed")}</p>}
      <ul className="mt-2 space-y-1">{state.liveVoices.filter(shown).map(row)}</ul>
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer py-2 text-sm text-muted-foreground">{t("settings.voice.others", { n: rest.length })}</summary>
          <ul className="space-y-1">{rest.map(row)}</ul>
        </details>
      )}
    </fieldset>
  );
}

// The OpenAI streaming engine: off by default, the key is write-only (the bridge never sends it back).
function OpenAiBlock({ readOnly }: { readOnly: boolean }) {
  const t = useT();
  const [state, setState] = useState<OpenAi | null>(null);
  const [key, setKey] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => void apiRequest<OpenAi>("/api/transcribe/openai").then(setState, () => setError(true)), []);
  const save = (body: { enabled?: boolean; key?: string | null; voice?: string; liveVoice?: string; liveCapMin?: number }) =>
    apiRequest<OpenAi>("/api/transcribe/openai", { method: "POST", body: JSON.stringify(body) }).then(
      (r) => (setState(r), setKey(""), setError(false)),
      () => setError(true),
    );
  const speech = useSpeechPrefs();
  const [ttsFailed, setTtsFailed] = useState(false);
  if (!state) return null;
  return (
    <>
    <div className="space-y-2 border-t p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 text-sm">
          <div className="font-medium">{t("settings.dictation.openai")}</div>
          <p className="text-muted-foreground">{t("settings.dictation.openaiHint")}</p>
        </div>
        <Switch checked={state.enabled} disabled={readOnly} onCheckedChange={(enabled) => void save({ enabled })} aria-label={t("settings.dictation.openai")} />
      </div>
      <div className="flex items-center gap-2">
        <input
          type="password"
          autoComplete="off"
          value={key}
          disabled={readOnly}
          onChange={(e) => setKey(e.target.value)}
          placeholder={state.keyConfigured ? t("settings.dictation.keyConfigured") : t("settings.dictation.keyLabel")}
          aria-label={t("settings.dictation.keyLabel")}
          className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm"
        />
        <Button size="sm" variant="outline" disabled={readOnly || !key.trim()} onClick={() => void save({ key })}>
          {t("settings.dictation.keySave")}
        </Button>
        {state.keyConfigured && (
          <Button size="sm" variant="outline" disabled={readOnly} onClick={() => void save({ key: null })}>
            {t("settings.dictation.keyClear")}
          </Button>
        )}
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0">
          {t("settings.dictation.liveCap")}
          <span className="block text-muted-foreground">{t("settings.dictation.liveCapHint")}</span>
        </span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={1440}
          key={state.liveCapMin}
          defaultValue={state.liveCapMin}
          disabled={readOnly}
          aria-label={t("settings.dictation.liveCap")}
          onBlur={(e) => {
            const n = Number(e.target.value);
            if (e.target.value && Number.isInteger(n) && n >= 0 && n <= 1440 && n !== state.liveCapMin) void save({ liveCapMin: n });
            else e.target.value = String(state.liveCapMin);
          }}
          className="h-9 w-20 shrink-0 rounded-md border bg-background px-3 text-sm"
        />
      </label>
      {error && <p className="text-sm text-destructive">{t("settings.dictation.failed")}</p>}
    </div>
    {state.liveVoices && <LiveVoiceBlock state={state} disabled={readOnly || !state.keyConfigured} onPick={(liveVoice) => void save({ liveVoice })} />}
    <VoicePersonaBlock readOnly={readOnly} />
    <div className="space-y-3 border-t p-4">
      <div className="font-medium text-sm">{t("settings.speech.title")}</div>
      {(
        [
          ["openaiVoice", "settings.speech.openaiVoice", "settings.speech.openaiVoiceHint"],
          ["summarize", "settings.speech.summarize", "settings.speech.summarizeHint"],
        ] as const
      ).map(([k, label, hint]) => (
        <div key={k} className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <div>{t(label)}</div>
            <p className="text-muted-foreground">{t(hint)}</p>
          </div>
          <Switch checked={(speech[k] ?? state.enabled) && state.keyConfigured} disabled={!state.keyConfigured} onCheckedChange={(v) => setSpeechPrefs({ [k]: v })} aria-label={t(label)} />
        </div>
      ))}
      <div className="flex items-center gap-3 text-sm">
        <span className="min-w-0 flex-1">{t("settings.speech.voice")}</span>
        <select
          aria-label={t("settings.speech.voice")}
          value={state.voice}
          disabled={readOnly || !state.keyConfigured}
          onChange={(e) => void save({ voice: e.target.value })}
          className="h-9 rounded-md border bg-background px-3 text-sm capitalize"
        >
          {state.voices?.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <ListenButton kind="tts" voice={state.voice} disabled={readOnly || !state.keyConfigured} onResult={(ok) => setTtsFailed(!ok)} />
      </div>
      {ttsFailed && <p role="alert" className="text-sm text-destructive">{t("settings.voice.failed")}</p>}
    </div>
    </>
  );
}

// The two silence delays, per device.
function DelaysBlock() {
  const t = useT();
  const prefs = useDictationPrefs();
  return (
    <div className="space-y-3 border-t p-4">
      {(
        [
          ["pause", "settings.dictation.pause", PAUSE_CHOICES],
          ["stop", "settings.dictation.stopAfter", STOP_CHOICES],
        ] as const
      ).map(([k, label, choices]) => (
        <label key={k} className="flex items-center justify-between gap-3 text-sm">
          <span>{t(label)}</span>
          <select value={prefs[k]} onChange={(e) => setDictationPrefs({ [k]: Number(e.target.value) })} className="h-9 rounded-md border bg-background px-3 text-sm">
            {choices.map((n) => (
              <option key={n} value={n}>
                {t("settings.dictation.seconds", { n: n.toLocaleString(getLocale()) })}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export function DictationControl({ device }: { device: DeviceAuth | undefined }) {
  const t = useT();
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState(false);
  const readOnly = isReadOnly(device);
  const load = useCallback(
    () =>
      apiRequest<{ models: Model[] }>("/api/transcribe/models")
        .then((r) => setModels(r.models))
        .catch(() => setError(true)),
    [],
  );
  useEffect(() => void load(), [load]);
  const busy = models?.some((m) => m.downloading);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [busy, load]);

  const act = (action: "download" | "delete", name: string) =>
    apiRequest(`/api/transcribe/models/${action}`, { method: "POST", body: JSON.stringify({ name }) })
      .then(load)
      .catch(() => setError(true));

  return (
    <Card className="gap-0 py-0">
      <div className="flex items-start gap-3 p-4">
        <Mic className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <div className="font-medium">{t("settings.dictation.title")}</div>
          <p className="text-sm text-muted-foreground">{t("settings.dictation.hint")}</p>
          {error && <p className="text-sm text-destructive">{t("settings.dictation.failed")}</p>}
        </div>
      </div>
      <ul className="divide-y border-t">
        {models?.map((m) => (
          <li key={m.name} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0 text-sm">
              <span className="font-medium">{m.name}</span>{" "}
              <span className="text-muted-foreground">
                {t("settings.dictation.size", { mb: m.mb })}
                {m.downloading ? ` · ${m.progress === null ? "…" : `${Math.round(m.progress * 100)} %`}` : m.present ? ` · ${t("settings.dictation.installed")}` : ""}
              </span>
            </div>
            {m.downloading ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            ) : m.present ? (
              m.deletable && (
                <Button size="sm" variant="outline" disabled={readOnly} onClick={() => void act("delete", m.name)}>
                  <Trash2 className="size-4" />
                  {t("settings.dictation.delete")}
                </Button>
              )
            ) : (
              <Button size="sm" variant="outline" disabled={readOnly} onClick={() => void act("download", m.name)}>
                <Download className="size-4" />
                {t("settings.dictation.download")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <DelaysBlock />
      <OpenAiBlock readOnly={readOnly} />
    </Card>
  );
}
