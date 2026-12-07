# PhotoGrid Annotator

PhotoGrid Annotator adds photography composition guides, annotation shortcuts, and screenshot export to Web Paint for Google Chrome™. In Chrome, the extension is named **摄影Web赏析工具**.

## Upstream attribution

This is an unofficial modification of **Web Paint for Google Chrome™ 3.2.0**, published by **Free Apps**. The drawing engine, floating toolbar, existing drawing tools, and their bundled assets come from that release. [Original Chrome Web Store listing](https://chromewebstore.google.com/detail/web-paint-for-google-chro/efifccmcdofkcjcleapkaeedlhcejcmd)

## Install in Chrome

1. Clone the repository.

   ```sh
   git clone https://github.com/jinchengli2022/PhotoGrid-Annotator.git
   ```

2. Open `chrome://extensions/` and enable **Developer mode**.
3. Select **Load unpacked** and choose the cloned `PhotoGrid-Annotator` folder containing `manifest.json`.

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
