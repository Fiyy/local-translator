# 本地翻译（Chrome 插件，Windows 版）

翻译由本机的 Ollama 完成，网页内容不离开这台电脑。

*A Chrome extension that translates web pages, PDFs, e-books, subtitles and comics with local Ollama models. Windows version; macOS is planned.*

## 平台
**当前版本只支持 Windows**，在 Windows 11、Chrome 158、Ollama 0.40.22、RTX 3070（8 GB 显存）上开发和测试。

**macOS 版计划中，还没有适配和测试。** 主要需要改这些地方：
- `OLLAMA_ORIGINS` 的设置方法（下面用的是 PowerShell）。
- 快捷键和悬停按键（现在是 Alt 和 Ctrl）。
- 漫画译文的字体（现在优先用微软雅黑）。
- 测试里写死的 Chrome 路径和 Windows 字体路径。

## 安装
需要 [Ollama](https://ollama.com) 和 Chrome 120 或更新版本。

1. 准备翻译模型，见下面的“模型”。
2. 只允许这个插件访问 Ollama（PowerShell，只需一次），然后退出并重新打开 Ollama：
   `[Environment]::SetEnvironmentVariable('OLLAMA_ORIGINS','chrome-extension://fomkkdficmakefadjmebobihjmdenfao','User')`
3. 下载本项目。打开 `chrome://extensions`，开启右上角“开发者模式”，点“加载已解压的扩展程序”，选择 `extension` 文件夹。
4. 点插件图标里的“开启这些功能”，允许在所有网站运行。不开启也能用图标、右键和快捷键翻译当前网页。

## 用法
| 功能 | 操作 |
|---|---|
| 翻译网页 / 恢复原文 | Alt+T、悬浮球、右键菜单或插件图标 |
| 提前翻译 | 自动：先译屏幕上的，再往下译约 3 屏；快速滚动时先译眼前的，滚远的先跳过 |
| 翻译整页（含菜单、页脚、按钮） | Alt+W |
| 翻译一段 | 按住 Ctrl 指向段落，再来一次取消 |
| 划词翻译 | 选中文字后点“译” |
| 翻译输入框 | 连按三次空格，或 Alt+I |
| 侧边栏翻译 | Alt+S |
| 视频字幕 | 先在播放器里打开原字幕，译文会显示在上方 |
| 图片文字 | 右键图片，“翻译图片里的文字”（只识别屏幕上看得到的部分） |
| PDF | 在 Chrome 里打开 PDF 后按 Alt+T，会转到阅读器：左边原页，右边同版式译文 |
| 网页漫画 | 点插件图标里的“翻译漫画”，或右键“翻译此页的漫画 / 恢复原图”，或悬浮球的“漫画”。先译屏幕上的，再提前译后面几张。可勾选“总是翻译此网站的漫画” |
| 本机文件 | 点插件图标里的“打开文件”，把文件或整个文件夹拖进去 |
| 　PDF、EPUB | 对照或仅译文 |
| 　字幕 SRT、VTT、ASS/SSA | 按前后文成组翻译，译文可以直接改；“导出字幕”按当前显示方式导出双语或仅译文 |
| 　漫画 CBZ、ZIP、一批图片 | 自动译完全部页，可暂停；“导出 CBZ”保存译好的整本 |
| 双语 / 仅译文、样式、总是/永不翻译、术语表 | 设置页 |

## 模型
- `hy-mt2-7b`（默认）：译文更好，约占 4.5 GB 显存。
- 插件图标里的“翻译模型”开关：关掉立刻释放显存，并且不再载入模型，图标上显示“关”。不关也行，闲置约 10 分钟后会自动释放。它不能启动或退出 Ollama 程序本身。
- `hy-mt2`：快约三倍，约占 1.4 GB 显存，玩游戏时用它。
- `gemma4:12b`：只用于图片和漫画。显存装不下，首次要等它载入，之后每页约 10–60 秒，字越多越慢。`gemma4:latest` 在 Ollama 0.40.22 里读不出图片内容，不能替代。

### 安装模型
模型不在本仓库里，请自己下载，并遵守各模型的许可。前两个不能直接用 Ollama 从 Hugging Face 拉下来的版本：自动生成的对话模板有错，7B 的结束符还被写成了 `$`，会截断译文。请在 `models` 文件夹里执行：

- 小模型：`ollama create hy-mt2 -f hy-mt2.Modelfile`，会自动下载。
- 7B：先从 Hugging Face 的 `tencent/Hy-MT2-7B-GGUF` 下载 Q4_K_M 的 GGUF 文件，再执行（需要 Python）：
  1. `python fix_7b_eos.py 下载的文件.gguf hy-mt2-7b-fixed.gguf`
  2. `ollama create hy-mt2-7b -f hy-mt2-7b.Modelfile`
- 图片和漫画（可选）：`ollama pull gemma4:12b`

只装小模型也能用，在插件图标里把模型换成 `hy-mt2` 即可。

## 安全设计
- `manifest.json` 里的 CSP 让插件的后台和页面只能连接 `http://127.0.0.1:11434`，由 Chrome 强制执行。
- “在所有网站运行”是可选权限，默认没有，随时可在设置页关闭。没有它时，`activeTab` 只在你操作后临时允许访问当前标签页。
- 没有统计、账号或自动更新。唯一的第三方代码是 Mozilla 的 pdf.js 6.5.438，原样放在 `extension/vendor/pdfjs`，来源和校验值见 `VERSION.txt`。它只在阅读器页面里运行，同样受上面的网络限制。
- 在线 PDF 由显示它的标签页向原网站重新读取，再交给阅读器；阅读器自己不能上网。
- 漫画图片优先从网页直接取；网站不允许时，把这张图单独显示一瞬间，从屏幕上截取。插件后台仍然不能上网。译文画在图片上方的独立图层里，不改动网页。
- 电子书只保留文字、基本格式和书内图片，脚本、内嵌页面和外链图片一律丢弃。
- 硬盘上只保存设置。译文缓存只在内存里，关闭 Chrome 就清空。
- 网页翻译不读取输入框和代码块。输入框只在你主动触发时读取，密码框始终不读。
- 译文只作为纯文本插入。网页读不到插件的面板，也不能伪造点击或按键来触发它。
- 网页里的脚本拿不到总是/永不翻译的网站列表和术语表。

## 已知限制
- PDF：扫描件没有文字，无法翻译；独立公式、旋转的文字和放不下译文的图中小字保留原文；正文里夹着的分数、根号、上下标在译文里可能丢失或变形，请对照左边原页；不能导出译好的 PDF。
- 电子书：只支持 EPUB，不支持 MOBI/AZW 和有版权保护（DRM）的书。
- 漫画：文字位置由模型给出大致范围，再按像素找准，偶尔会贴错或漏掉；画在画面上的拟声词不翻译；彩色或花纹底上的文字用半透明底块盖住；人名前后可能不统一，可以在术语表里固定。不支持 CBR/RAR/7z，请先解压。
- 网页漫画：网站不让读取图片时，画面会闪一下；标签页要保持在前台。
- 字幕：只译文字，时间轴不动。旧文件的编码靠猜，猜错时在阅读器顶部改选。
- 视频字幕：YouTube、Netflix、Udemy、Prime Video 按网页结构适配，还没有实测过；使用标准字幕轨道的网站可用。视频自己全屏（而不是播放器全屏）时显示不了。
- 仅译文模式下，加粗等样式会丢失，链接会保留；模型没保住链接时，那一段改为双语显示。
- 其他网站的内嵌框架，需要“在所有网站运行”才能翻译。

## 测试
Ollama 运行时执行以下命令。它们使用临时的 Chrome 配置，不碰日常使用的浏览器。
- `node test/run.mjs`：网页翻译、隐私和网络锁。
- `node test/order.mjs`：翻译顺序、预翻译范围和快速滚动。
- `node test/inline.mjs`：句中带样式的词（斜体、引号、脚注）不会把句子拆开。
- `node test/reader.mjs`：PDF 和电子书阅读器。样本文件由 `python test/make_fixtures.py` 生成。
- `node test/files.mjs`：字幕文件和漫画，约 5 分钟。设 `SUBS=1` 只测字幕。样本需要 Pillow 和 Windows 自带字体。
- `node test/features.mjs`：其余功能。设 `IMAGE=1` 会加测图片翻译。

测试需要 Node.js，并假定 Chrome 装在 `C:/Program Files/Google/Chrome/`。

## 许可证
本项目的代码使用 [MIT 许可证](LICENSE)。第三方代码和模型按各自的许可。

## 第三方代码
`extension/vendor/pdfjs` 是 Mozilla 的 pdf.js（Apache-2.0），许可证在该文件夹内。
