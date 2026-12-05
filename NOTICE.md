# SoDalia

SoDalia 是一个**非官方**的第三方集成：把 [Folia](https://github.com/chthollyphile/folia-major) 的歌词可视化
接进汽水音乐（Soda Music）的播放页，并在封面上补上 3D 倾斜 / 按下回弹 / 拖拽旋转三套交互。

## 与上游的关系

- **可视化部分**（`folia/` 目录、18 种歌词样式、调参面板、主题与字体管线、字幕浮层）全部来自
  **Folia**，作者 **chthollyphile**，仓库
  [github.com/chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)，以 **AGPL-3.0** 授权。
- SoDalia 只提供**宿主与桥接**：注入脚本、iframe 宿主、状态/音频/时钟桥、注入工具与测试脚本，
  以及为了让可视化在汽水的环境里正常显示所做的少量上游补丁（逐条列在
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §8）。
- SoDalia 与 Folia 作者、汽水音乐官方**没有任何隶属或背书关系**。

## 第二个引擎（Mineradio）

可视化页的第二个引擎是 **[Mineradio](https://github.com/XxHuberrr/Mineradio-paused)**（作者 **XxHuberrr**，
**GPL-3.0**）的**源码级移植**：它的 `public/` 目录整棵树原样运行在 iframe 里，SoDalia 只提供
`src/sodalia-skills/mineradio-port/sodalia-bridge.js`（对接播放状态、频谱、歌词与 `/api` 桩）。
GPL-3.0 与 AGPL-3.0 兼容；再分发时请同时保留该项目的 LICENSE 与 NOTICE，并注明本项目做了移植与桥接。

## 许可证

- SoDalia 自身代码：**AGPL-3.0**（见 [LICENSE](LICENSE)）。
- 由于本项目在运行时会组合 Folia 的代码，整体分发同样受 **AGPL-3.0** 约束；
  源码已随本仓库提供（`src/`、`config/`、`tools/`），修改后请同样以 AGPL-3.0 开放。
- 本仓库**不包含**汽水音乐的任何二进制、asar 或资源；也不包含 Folia 的图片素材。
- `cappella/emo`、`cappella/avatar` 等资源目录在本仓库中为空（上游同样只放 README），
  因此表情消息与头像会退化为纯色块，这是预期行为。

## 免责声明

本项目仅用于个人学习与自用，请遵守汽水音乐的用户协议与当地法律；
不要分发修改后的客户端，不要用于商业用途。
若 Folia 作者或汽水音乐官方认为本项目不妥，请联系删除。
