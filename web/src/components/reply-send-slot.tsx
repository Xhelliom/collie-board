import type { ComponentProps } from "react";

import { SendButton } from "@/components/ui/chat/send-button";
import { VoiceCallButton, startVoiceCall, useCallBusy, useVoiceAvailable } from "@/components/voice-call";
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
 */
export function ReplySendSlot({ text, onSend, voiceTarget, ...send }: Props) {
  const voice = useVoiceAvailable(!!voiceTarget);
  const calling = useCallBusy();
  const empty = text.trim() === "";
  const wave = voice && voiceTarget && empty ? voiceTarget : null;
  const besideStop = !!wave && !!send.working && !!send.onStop;
  return (
    <>
      {wave && <VoiceCallButton quiet={besideStop} onClick={() => startVoiceCall(wave)} disabled={send.disabled || calling} />}
      {(!wave || besideStop) && <SendButton {...send} onClick={onSend} hasContent={!empty} />}
    </>
  );
}
