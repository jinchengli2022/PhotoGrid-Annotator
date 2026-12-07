# PhotoGrid Annotator

**摄影Web赏析工具**是一款 Chrome 扩展。你可以在网页照片上叠加三分线，用画笔、形状和文字做标注，并将框选区域或整张网页保存为 PNG。

## 原扩展署名

本项目是 **Free Apps** 发布的 **Web Paint for Google Chrome™ 3.2.0** 的非官方改版。绘图引擎、悬浮工具栏、原有绘图工具及其随附资源沿用自该版本。[原扩展的 Chrome 应用商店页面](https://chromewebstore.google.com/detail/web-paint-for-google-chro/efifccmcdofkcjcleapkaeedlhcejcmd)

## 安装到 Chrome

1. 克隆本仓库。

   ```sh
   git clone https://github.com/jinchengli2022/PhotoGrid-Annotator.git
   ```

2. 在 Chrome 地址栏打开 `chrome://extensions/`，启用右上角的「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的 `PhotoGrid-Annotator` 文件夹。

如果 `Alt+W` 已被原扩展占用，可以在 `chrome://extensions/shortcuts` 中重新分配。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Alt+W` | 打开或关闭网页上的绘图层 |
| `Alt+G` | 开启三分线框选。拖动框住照片，松手后生成三分线 |
| `Alt+S` | 将最近一次框选的三分线区域保存为 PNG。未添加三分线时，保存整张网页 |
| `Alt+Shift+D` | 在画笔和形状之间切换 |
| `Alt+P` / `Alt+T` | 切换到画笔或文字工具 |
| `Alt+R` | 切回上一个使用的工具 |
| `Alt+Z` / `Alt+D` | 撤销上一步或清除所有标注 |

编辑快捷键在绘图层获得焦点时生效。保存的截图包含截图范围内的标注。
