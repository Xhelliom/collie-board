# Herdwise identity

The sign is a sheepdog's outrun: the dog (amber) runs round the flock (three wool dots) and leaves
it one way out. Pine `#14342E` · wool `#F3EFE4` · amber `#F0A63A`. Type: IBM Plex Sans SemiBold.

| File | Use |
| --- | --- |
| `../../web/public/favicon.svg` | The logo: mark on its rounded tile. Browser tab and in-app mark. |
| `herdwise-wordmark.svg` | Logo + "Herdwise" (outlined text, follows light/dark). |
| `herdwise-icon-maskable.svg` | Full-bleed source of the install icons (mark inside the maskable safe zone). |
| `social-preview.png` | 1280×640 GitHub social preview — uploaded by hand in the repository settings. |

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
