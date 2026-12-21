SoDalia 1.5.0 —— 汽水音乐 x Folia 歌词可视化（一键安装包，多版本适配）
=========================================================

【v1.5.0 适配更新】汽水音乐在 3.9.0 之后改用「小版本包」热更新：
  真正被加载的 main.asar 位于 <汽水目录>\Packages\<版本>\main.asar（根目录，无 resources 子目录）。
  本安装器会自动识别当前生效的版本，并把补丁写入所有已安装版本的 main.asar，
  因此无论汽水升级到 3.7 / 3.9 / 4.0 还是后续版本，双击安装即可正常生效。
  卸载会同步恢复所有版本为官方原版。

【怎么装】
  1. 先完全退出汽水音乐（右下角托盘图标右键 → 退出）
  2. 双击  Install-SoDalia.cmd
  3. 看到"安装完成"后，安装器会自动启动汽水
  4. 悬停封面看 3D 倾斜，双击封面进入可视化；Esc / 右键 / 顶栏返回 退出

  如果双击没反应或闪退：右键 Install-SoDalia.cmd → 以管理员身份运行
  （安装到 C:\Program Files 下的汽水才需要管理员）

【怎么卸载】
  双击 Uninstall-SoDalia.cmd，会把官方原版 main.asar 拷回去并重启汽水。

  如果安装器被删了，也可以手动恢复：
    Copy-Item "<汽水目录>\resources\main.asar.backup-original" "<汽水目录>\resources\main.asar" -Force

【安装器做了什么】
  · 找到汽水目录（D:\Soda Music\3.9.0 等常见位置，或正在运行的进程）
  · 关闭汽水，备份 resources\main.asar 为 main.asar.backup-original（只备份一次）
  · 往 main.asar 里写入：
        assets/soda-overlay.js          注入脚本
        soda-folia-visualizer/...       可视化页面（预构建，无需 Node/Python）
    并在 main.html 里把 soda-overlay.js 插到主 bundle 之前
  · 校验后替换 main.asar，再启动汽水

【它不会做什么】
  · 不改 main.node / entry.node / SodaMusic.exe
  · 不联网、不上传任何数据
  · 不碰你的登录状态、歌单、缓存

【出问题怎么办】
  · 汽水起不来：双击 Uninstall-SoDalia.cmd 恢复原版（会恢复所有已安装版本）
  · 安装后没变化：先完全退出汽水（托盘右键→退出）再装；确认没有杀软拦截写入
  · 双击后一片黑：说明预构建文件缺失，重新解压整个压缩包（不要只解压 cmd）
  · 汽水升级后失效：再双击一次 Install-SoDalia.cmd 即可（新版本会自动纳入补丁）
  · 想调设置：汽水 设置 → 左栏最后一项 SoDalia

【许可与声明】
  可视化引擎来自 Folia（作者 chthollyphile，AGPL-3.0）：
      https://github.com/chthollyphile/folia-major
  本项目 AGPL-3.0，源码：https://github.com/ShirakawaFM/SoDalia
  非官方集成，与汽水音乐官方、Folia 作者无隶属关系；仅供个人学习自用。
