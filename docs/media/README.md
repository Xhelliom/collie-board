# Herdwise identity

The sign is a sheepdog's outrun: the dog (amber) runs round the flock (three wool dots) and leaves
it one way out. Pine `#14342E` · wool `#F3EFE4` · amber `#F0A63A`. Type: IBM Plex Sans SemiBold.

| File | Use |
| --- | --- |
| `../../web/public/favicon.svg` | The logo: mark on its rounded tile. Browser tab and in-app mark. |
| `herdwise-wordmark.svg` | Logo + "Herdwise" (outlined text, follows light/dark). |
| `herdwise-icon-maskable.svg` | Full-bleed source of the install icons (mark inside the maskable safe zone). |
| `social-preview.png` | 1280×640 GitHub social preview — uploaded by hand in the repository settings. |
| `demo.mp4` · `demo.webp` | The README demo: 29 s film with music, and its silent animated copy GitHub shows inline. |
| `demo-1-orchestrator.png` … `demo-7-multi-machine.png` | One still per feature, taken from the film. |
| `demo-src/` | Source of the film — its own `package.json`, outside the app's build and tests. |

Regenerate the rasters in `web/public/` after editing a source (`rsvg-convert`, ImageMagick):

```sh
M=docs/media/herdwise-icon-maskable.svg; P=web/public
rsvg-convert -w 512 $M | magick - -alpha off PNG24:$P/web-app-manifest-512x512.png
rsvg-convert -w 192 $M | magick - -alpha off PNG24:$P/web-app-manifest-192x192.png
sed 's/scale(.68)/scale(.86)/' $M | rsvg-convert -w 180 | magick - -alpha off PNG24:$P/apple-touch-icon.png
rsvg-convert -w 96 $P/favicon.svg -o $P/favicon-96x96.png
for s in 16 32 48; do rsvg-convert -w $s $P/favicon.svg -o /tmp/f$s.png; done
magick /tmp/f16.png /tmp/f32.png /tmp/f48.png $P/favicon.ico
```

## The demo film

The film shows the real interface on an invented project, never a real board. `demo-src/` holds the
three steps; it needs Chrome, `ffmpeg`, and a **throwaway** bridge — its own state directory, an empty
git repository, and no herdr socket:

```sh
D=$(mktemp -d); git init -q -b main $D/git/tidewatch && git -C $D/git/tidewatch commit -q --allow-empty -m init
env HOME=$D HERDWISE_STATE_DIR=$D/state HERDR_SOCKET_PATH=$D/none.sock HERDWISE_HC_SOCKET=$D/nohc.sock \
  HERDWISE_PORT=8799 HERDWISE_SKIP_SERVE=1 bun run bridge/index.ts &   # after `bun run build`
cd docs/media/demo-src && bun install
REPO=$D/git/tidewatch node seed.mjs   # the invented project: roadmap, phases, lots, cards
node capture.mjs                      # the real UI, shot by shot, into shots/
node render.mjs                       # montage.html frame by frame → ../demo.mp4, ../demo.webp, the stills
```

`mocks.mjs` supplies only what a bridge without a herd cannot know: live agents, the orchestrator's
conversation, a GPT Live call (the call screen is real, its transport is faked) and the paired
machines. `montage.html` opens in a browser as a preview. `music.mp3` was generated with ElevenLabs Music.
