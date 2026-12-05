# Voice dictation and reading aloud

**Status:** ✅ decided — 2026-12-02.

Set up in **Settings → System** (the **Dictation** card, then **Reading aloud**). Two dictation engines: **local** (whisper.cpp, free, on your machine) or **OpenAI** (streaming, paid).

## Use
- **Dictate** (mic) in an input: new card, reply to an agent, comment. **Stop dictation** ends it.
- **Read aloud** (speaker) next to an agent reply; **Stop reading** cuts it off.

## Local engine: whisper.cpp
1. **Install `whisper-cli`** on the machine running Collie, in the `PATH` (binary `whisper-cli` or `whisper-cpp`) — your distribution's package or a whisper.cpp build. Restart the bridge (`herdr plugin action invoke restart --plugin herdr.collie-board`).
2. **Download a model by hand**: Settings → System → **Dictation** → the model's line → **Download** (`tiny` 78 MB, `base` 148 MB, `small` 488 MB, `large-v3-turbo` 1.6 GB). **Nothing downloads by itself.** **Delete** frees the space.
3. The mic appears as soon as a model is “installed”.

## OpenAI (paid)
1. On platform.openai.com, create a **restricted key** (*Restricted*) with only: **Realtime** and **Model capabilities** (the latter covers the voice and the spoken summary).
2. Set a monthly **spending limit** on that key's OpenAI project.
3. Settings → **Dictation: OpenAI streaming (paid)** → paste the key into **OpenAI key** → **Save** (**Clear** removes it; the key is never shown again) → turn the switch on.
4. Reading: **OpenAI voice (paid)** and **Summarise for speech (paid)** (2 to 4 spoken sentences) — they need the key and are set **per device**; **OpenAI voice** is on by default while the OpenAI switch is. **OpenAI voice used** (marin by default, cedar, coral, sage, ash, nova) applies to all devices. Playback starts while the audio is still arriving.

**What you should see**: words appear as you speak. If OpenAI fails → “OpenAI dictation failed — using the local engine”, and the browser's voice replaces the OpenAI voice.

**Traps**
- No mic button: no model downloaded, or `whisper-cli` missing from the service's `PATH`.
- The mic needs a **secure context** (HTTPS) and the browser's permission.
- Key refused / 502: not enough key permissions, or spending limit reached.
- A model already in `~/.local/share/loquivox/models/` is used as is (cannot be deleted from here).
