import { Loader2, Mic, Square } from "lucide-react";
import * as React from "react";

import { useT } from "@/i18n";
import { useDictation } from "@/hooks/use-dictation";
import { cn } from "@/lib/utils";

const FIELD =
  "field-sizing-content max-h-40 min-h-11 w-full resize-none rounded-md border border-input bg-background px-3 py-2.5 text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";

// Auto-growing message composer: a styled textarea plus a mic button (local dictation — hidden when the
// bridge has no whisper.cpp). Auto-capitalization is off: this drives a terminal (shell commands,
// slash-commands, agent replies) where a forced leading capital is usually wrong. (Callers can still
// override via props.)
function ChatInput({ className, ref, ...props }: React.ComponentProps<"textarea">) {
  const t = useT();
  const inner = React.useRef<HTMLTextAreaElement | null>(null);
  const setRef = (el: HTMLTextAreaElement | null) => {
    inner.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };
  const dictation = useDictation((text) => {
    const el = inner.current;
    if (!el) return;
    // Typed through React's own onChange, so every caller keeps its own state handling.
    const sep = el.value && !/\s$/.test(el.value) ? " " : "";
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, el.value + sep + text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const active = dictation.state !== "idle";
  const current = String(props.value ?? "");
  const ghost = dictation.partial ? (current && !/\s$/.test(current) ? " " : "") + dictation.partial : "";

  return (
    <div className="relative w-full min-w-0">
      <textarea
        ref={setRef}
        data-slot="chat-input"
        autoComplete="off"
        autoCapitalize="none"
        // On Android Chrome a tap on a word the spellchecker underlined opens the browser's suggestion
        // menu, which takes the focus and hides the keyboard. Every caller (pane composer, orchestrator,
        // card prompt) drives an agent, so the browser check is off; the keyboard's own correction stays.
        spellCheck={false}
        className={cn(FIELD, dictation.available && "pr-11", active && "text-transparent caret-foreground", className)}
        {...props}
        // While dictating the field shows typed text + provisional text (the overlay below paints the
        // provisional part grey); the caller's value is untouched until the final text is committed.
        value={active ? current + ghost : props.value}
        readOnly={active || props.readOnly}
      />
      {active && (
        <div aria-hidden className={cn(FIELD, "pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words border-transparent bg-transparent shadow-none ring-0", dictation.available && "pr-11", className)}>
          <span className="text-foreground">{current}</span>
          <span className="text-muted-foreground">{ghost}</span>
        </div>
      )}
      {dictation.available && (
        <button
          type="button"
          onClick={dictation.toggle}
          disabled={dictation.state === "finalizing" || props.disabled}
          aria-label={t(dictation.state === "recording" ? "dictation.stop" : "dictation.start")}
          className={cn("absolute right-1.5 bottom-1.5 flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent disabled:opacity-50", dictation.state === "recording" && "bg-destructive/15 text-destructive")}
        >
          {dictation.state === "finalizing" ? <Loader2 className="size-4 animate-spin" /> : dictation.state === "recording" ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}
        </button>
      )}
    </div>
  );
}

export { ChatInput };
