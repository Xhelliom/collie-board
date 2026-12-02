import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Mic, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/i18n";
import { apiRequest } from "@/lib/api";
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
    </Card>
  );
}
