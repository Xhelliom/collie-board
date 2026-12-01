import { useEffect, useState } from "react";
import { Loader2, UserRound } from "lucide-react";

import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiRequest } from "@/lib/api";
import { boardErrorMessage } from "@/lib/board";
import { setStatus } from "@/lib/status";

// « Mon profil » (bridge/profile.ts): how colleagues on a shared board see me — name, initials, photo.
// The photo is shrunk HERE to a small square before it leaves the device: the journal carries it to
// every pair, so it must stay a thumbnail. `.collie/people.toml` still wins on the name if it lists me.

interface Profile {
  email: string | null;
  name: string | null;
  initials: string | null;
  /** On read, the URL the bridge serves it at; on save, base64 bytes (or "" to remove it). */
  photo: string | null;
}

const SIZE = 128;

/** A picked image → a centred SIZE×SIZE square, WebP (JPEG where the browser can't encode WebP), as base64. */
export async function thumbnail(file: Blob): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  canvas.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  const encode = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.85));
  let blob = await encode("image/webp");
  // A browser that cannot encode WebP silently hands back a PNG — a JPEG is smaller.
  if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg");
  if (!blob) throw new Error("encode failed");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function ProfileControl() {
  const t = useT();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [initials, setInitials] = useState("");
  /** undefined: unchanged; "": removed; else the new thumbnail's base64. */
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    apiRequest<Profile>("/api/profile", { signal: ac.signal })
      .then((p) => {
        setProfile(p);
        setName(p.name ?? "");
        setInitials(p.initials ?? "");
      })
      .catch(() => setFailed(true));
    return () => ac.abort();
  }, []);

  async function pick(file: File | undefined) {
    if (!file) return;
    try {
      setPhoto(await thumbnail(file));
    } catch {
      setStatus(t("settings.profile.badImage"), "error");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      // No `photo` key: the bridge keeps the one it has, so saving a name never drops it.
      const body = photo === undefined ? { name, initials } : { name, initials, photo };
      const p = await apiRequest<Profile>("/api/profile", { method: "PUT", body: JSON.stringify(body) });
      setProfile(p);
      setPhoto(undefined);
      setStatus(t("settings.profile.saved"), "success");
    } catch (err) {
      setStatus(t("error.saveFailed", { error: boardErrorMessage(err) }), "error");
    } finally {
      setBusy(false);
    }
  }

  if (failed) return null;
  if (!profile) return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  const shown = photo === undefined ? profile.photo : photo ? `data:image/webp;base64,${photo}` : null;

  return (
    <Card className="gap-3 p-4" role="region" aria-label={t("settings.profile.title")}>
      <div className="flex items-start gap-3">
        <UserRound className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <div className="font-medium">{t("settings.profile.title")}</div>
          <p className="text-sm text-muted-foreground">{t("settings.profile.hint", { email: profile.email ?? "—" })}</p>
        </div>
      </div>
      {!profile.email ? (
        <p className="text-sm text-destructive">{t("settings.profile.noEmail")}</p>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            {shown ? (
              <img src={shown} alt={t("settings.profile.photo")} className="size-16 rounded-full object-cover" />
            ) : (
              <span className="grid size-16 place-items-center rounded-full bg-muted text-lg font-semibold text-muted-foreground">{initials || "?"}</span>
            )}
            <div className="flex flex-col gap-1.5">
              <label className="cursor-pointer text-sm font-medium underline underline-offset-2">
                {t("settings.profile.choose")}
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
              </label>
              {shown && (
                <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-2" onClick={() => setPhoto("")}>
                  {t("settings.profile.remove")}
                </button>
              )}
            </div>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            {t("settings.profile.name")}
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="rounded-md border bg-background px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t("settings.profile.initials")}
            <input
              value={initials}
              maxLength={3}
              autoCapitalize="characters"
              onChange={(e) => setInitials(e.target.value.toUpperCase())}
              className="w-20 rounded-md border bg-background px-3 py-2"
            />
          </label>
          <Button type="submit" className="self-start" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t("settings.profile.save")}
          </Button>
        </form>
      )}
    </Card>
  );
}
