# PhotoGrid Annotator

PhotoGrid Annotator adds photography composition guides, annotation shortcuts, and screenshot export to Web Paint for Google Chrome™. In Chrome, the extension is named **摄影Web赏析工具**.

## Upstream attribution

This is an unofficial modification of **Web Paint for Google Chrome™ 3.2.0**, published by **Free Apps**. The drawing engine, floating toolbar, existing drawing tools, and their bundled assets come from that release. [Original Chrome Web Store listing](https://chromewebstore.google.com/detail/web-paint-for-google-chro/efifccmcdofkcjcleapkaeedlhcejcmd)

This repository contains the PhotoGrid changes and a build script. The build takes the original extension files from your own Chrome installation. Those files retain their original ownership and terms.

## Build and load in Chrome

1. Install Web Paint for Google Chrome™ 3.2.0 from the Chrome Web Store. Its extension ID is `efifccmcdofkcjcleapkaeedlhcejcmd`.
2. Find the original extension folder that contains `manifest.json`. On Linux with Chrome's default profile, the usual path is `~/.config/google-chrome/Default/Extensions/efifccmcdofkcjcleapkaeedlhcejcmd/3.2.0_0`.
3. Run the following command from this repository with Python 3.9 or later. Replace the example path with the original extension folder.

   ```sh
   python3 build.py /path/to/web-paint/3.2.0_0
   ```

4. Open `chrome://extensions/`, enable Developer mode, select **Load unpacked**, and choose `dist/PhotoGrid-Annotator`.

Check `chrome://extensions/shortcuts` if the original extension already uses `Alt+W`.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+W` | Open or close the drawing overlay |
| `Alt+G` | Drag a rectangle around a photo and release to add rule-of-thirds guides |
| `Alt+S` | Save the latest framed area as a PNG, or save a full-page PNG when there is no frame |
| `Alt+Shift+D` | Switch between the pen and shapes |
| `Alt+P` / `Alt+T` | Use the pen or text tool |
| `Alt+R` | Switch to the previously used tool |
| `Alt+Z` / `Alt+D` | Undo or clear all annotations |

Editing shortcuts operate while the drawing overlay has focus. A saved screenshot includes the annotations in the captured area.
