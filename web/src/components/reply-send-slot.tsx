import { type ComponentProps, useContext, useEffect, useState } from "react";

import { SendButton } from "@/components/ui/chat/send-button";
import { VoiceCallButton, startVoiceCall, useCallBusy, useVoiceAvailable } from "@/components/voice-call";
import { DictationContext } from "@/hooks/use-dictation";
import type { VoiceTarget } from "@/lib/voice-live";

type Props = Omit<ComponentProps<typeof SendButton>, "hasContent" | "onClick" | "type"> & {
  /** What is in the field: the wave is only offered while it is empty. */
  text: string;
  onSend: () => void;
  /** Who a live voice call from this box reaches (ADR 0067). */
  voiceTarget?: VoiceTarget;
};

/**
 * The right-hand end of any box that talks to an agent: the wave in place of Send while the field is
 * empty, Send as soon as there is text, and during a turn the wave beside Stop — a busy agent can be called.
 * While the box dictates it is Send alone: a tap stops the mic and sends once everything is transcribed.
 */
export function ReplySendSlot({ text, onSend, voiceTarget, ...send }: Props) {
  const voice = useVoiceAvailable(!!voiceTarget);
  const calling = useCallBusy();
  const dictation = useContext(DictationContext);
  const dictating = !!dictation && dictation.state !== "idle";
  // Send tapped while dictating: it goes once the last piece is in the field, so with the next render's `onSend`.
  const [pending, setPending] = useState<"waiting" | "ready" | null>(null);
  useEffect(() => {
    if (pending !== "ready") return;
    setPending(null);
    onSend();
  }, [pending, onSend]);
  const sendDictated = () => {
    setPending("waiting");
    void dictation!.stop().then(() => setPending("ready"));
  };
  const empty = text.trim() === "" && !(dictating && dictation.partial);
  const wave = voice && voiceTarget && empty && !dictating && !pending ? voiceTarget : null;
  const besideStop = !!wave && !!send.working && !!send.onStop;
  return (
    <>
      {wave && <VoiceCallButton quiet={besideStop} onClick={() => startVoiceCall(wave)} disabled={send.disabled || calling} />}
      {(!wave || besideStop) && (
        <SendButton
          {...send}
          onClick={dictating ? sendDictated : onSend}
          onStop={dictating || pending ? undefined : send.onStop}
          busy={send.busy || !!pending}
          hasContent={!empty}
        />
      )}
    </>
  );
}
