import { Loader2, Mic } from "lucide-react";
import * as React from "react";

import { useT } from "@/i18n";
import { DictationContext, useDictation } from "@/hooks/use-dictation";
import { cn } from "@/lib/utils";

const FIELD =
  "field-sizing-content max-h-40 min-h-11 w-full resize-none rounded-md border border-input bg-background px-3 py-2.5 text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";

// Inside the pill the field has no chrome of its own: the pill is the box.
const BARE = "max-h-32 border-0 bg-transparent px-2 shadow-none focus-visible:ring-0";

type Props = React.ComponentProps<"textarea"> & {
  /** The send button. Giving it turns the field into the floating pill of a message box. */
  send?: React.ReactNode;
  /** Round button on the pill's left (« + », attach). */
  left?: React.ReactNode;
  /** Shown on the pill's second row, while writing: who the message goes to. */
  chip?: React.ReactNode;
  /** Text offered grey in place of the placeholder; a tap, Tab or → on the empty field asks for it. */
  suggestion?: string;
  onAccept?: () => void;
};

// Auto-growing message composer: a styled textarea plus a mic button (local dictation — hidden when the
// bridge has no whisper.cpp). Auto-capitalization is off: this drives a terminal (shell commands,
// slash-commands, agent replies) where a forced leading capital is usually wrong. (Callers can still
// override via props.)
function ChatInput({ className, ref, send, left, chip, suggestion, onAccept, onFocus, onBlur, onClick, onKeyDown, ...props }: Props) {
  const t = useT();
  const [focused, setFocused] = React.useState(false);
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

  const shown = active ? current + ghost : props.value;
  const overlay = React.useRef<HTMLDivElement>(null);
  const pill = send !== undefined;
  // At rest one row; while writing (focus or text) the text takes the whole width above the buttons.
  const offered = current + ghost === "" ? suggestion : undefined;
  const expanded = active || focused || !!offered || current + ghost !== "";
  const pad = pill ? cn(BARE, !expanded && "placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap") : dictation.available && "pr-11";

  // Past its max height the field follows what is being written. Only with the caret at the end (or while
  // dictating): an edit higher up stays where it is.
  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    if (active || el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight;
    if (overlay.current) overlay.current.scrollTop = el.scrollTop;
  }, [shown, active, expanded]);
  // An uncontrolled field has no `value` to watch: its own input event does the same.
  const follow = (el: HTMLTextAreaElement) => {
    if (el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight;
  };

  const field = (
    <>
      <textarea
        ref={setRef}
        data-slot="chat-input"
        autoComplete="off"
        autoCapitalize="none"
        // On Android Chrome a tap on a word the spellchecker underlined opens the browser's suggestion
        // menu, which takes the focus and hides the keyboard. Every caller (pane composer, orchestrator,
        // card prompt) drives an agent, so the browser check is off; the keyboard's own correction stays.
        spellCheck={false}
        className={cn(FIELD, "block", pad, active && "text-transparent caret-foreground", className)}
        {...props}
        placeholder={offered ?? props.placeholder}
        onClick={(e) => {
          if (offered && !active) onAccept?.();
          onClick?.(e);
        }}
        onKeyDown={(e) => {
          if (offered && !active && (e.key === "Tab" || e.key === "ArrowRight") && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            onAccept?.();
          }
          onKeyDown?.(e);
        }}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        // While dictating the field shows typed text + provisional text (the overlay below paints the
        // provisional part grey); the caller's value is untouched until the final text is committed.
        value={shown}
        onInput={(e) => {
          follow(e.currentTarget);
          props.onInput?.(e);
        }}
        // The painted text below follows the transparent one the finger scrolls.
        onScroll={(e) => {
          if (overlay.current) overlay.current.scrollTop = e.currentTarget.scrollTop;
          props.onScroll?.(e);
        }}
        readOnly={active || props.readOnly}
      />
      {active && (
        <div ref={overlay} aria-hidden className={cn(FIELD, pad, "pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words border-transparent bg-transparent shadow-none ring-0", className)}>
          <span className="text-foreground">{current}</span>
          <span className="text-muted-foreground">{ghost}</span>
        </div>
      )}
    </>
  );
  const listening = dictation.state === "recording";
  const mic = dictation.available && (
    <button
      type="button"
      onClick={dictation.toggle}
      disabled={dictation.state === "finalizing" || props.disabled}
      aria-label={t(listening ? "dictation.stop" : "dictation.start")}
      aria-pressed={listening}
      className={cn(
        "flex shrink-0 items-center justify-center gap-1.5 rounded-full text-foreground hover:bg-accent disabled:opacity-50",
        pill ? "relative h-11 min-w-11 bg-muted" : "absolute right-1.5 bottom-1.5 size-8",
        // Listening: a solid colour, unmistakable at a glance — and still not a stop button.
        listening && "bg-status-working text-background hover:bg-status-working",
        listening && pill && "px-3.5",
      )}
    >
      {/* A ring pulses just outside the fill; still, but there, under reduced motion. */}
      {listening && <span aria-hidden data-slot="mic-pulse" className="pointer-events-none absolute -inset-1 rounded-full border-2 border-status-working motion-safe:animate-pulse" />}
      {dictation.state === "finalizing" ? <Loader2 className="size-5 animate-spin" /> : <Mic className="size-5" strokeWidth={2.25} />}
      {/* Only the pill has room for a word; the bare field's mic sits over its text. */}
      {listening && pill && <span className="text-sm font-semibold whitespace-nowrap">{t("dictation.listening")}</span>}
    </button>
  );

  if (!pill) {
    return (
      <div className="relative w-full min-w-0">
        {field}
        {mic}
      </div>
    );
  }
  return (
    <div
      data-slot="chat-pill"
      data-expanded={expanded}
      // A press on a pill button must not blur the field: the keyboard would drop and the pill fold
      // back under the finger before the click lands.
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
      }}
      className="flex w-full min-w-0 flex-wrap items-center gap-1.5 rounded-[1.75rem] border border-border bg-card/95 p-1.5 shadow-lg backdrop-blur"
    >
      {left}
      {/* Same element in both layouts: only its order and width change, so focus survives. */}
      <div className={cn("relative min-w-0", expanded ? "order-first basis-full" : "flex-1")}>{field}</div>
      {expanded && <div className="flex min-w-0 flex-1 items-center gap-2">{chip}</div>}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {mic}
        <DictationContext value={dictation}>{send}</DictationContext>
      </div>
    </div>
  );
}

export { ChatInput };
