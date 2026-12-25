# Skill 仓库（SkillVault）

把你的 Skill 收进一个干净的仓库：仓库、入库、图谱、灵感四入口，无登录打开即用。

不用注册账号、没有服务器：打开即用，数据默认只存本机。多端同步用你自己的
GitHub 私密 Gist（零服务器成本），或一键导出/导入 JSON 备份。

<!-- 功能截图占位：把截图放到 docs/ 后取消注释
![仓库](docs/screenshot-warehouse.png)
![图谱](docs/screenshot-graph.png)
![入库](docs/screenshot-ingest.png)
-->

## 功能

- **仓库**：搜索栏 + 大分类一步步往下点；最近收藏/最近入库合并按钮；合集主卡片（子技能不平铺，合集内可搜可筛、单独星标）；场景模糊搜索（搜“做视频”“保留格式”也能命中并显示命中词）。
- **分类**：按用途一步步往下点（大类 → 小分类 → Skill），只显示有货的分类，
  空分类不占地方；搜索直达；长按分类可改名、删除、新增自定义分类。
- **图谱**：Obsidian 式关系网，防重叠（斥力+最小间距+标签避让），单击节点毛玻璃预览卡（简介/看详情/一键复制），按分类/标签切换，合集单节点。
- **灵感**：一句话新建想开发的 Skill，状态标签、关联参考 Skill，左向右树状图编辑（拖拽平移、滚轮缩放、双击改字、Tab/Enter 加节点），可转为正式 Skill。
- **深色/浅色**：中性灰阶 + 蓝色按钮，侧栏下方/顶栏切换并记住。全局 Ctrl+K 毛玻璃搜索。详情页结构化（场景/触发词/文件列表/更新记录）、一键复制 SKILL.md、打包下载。
- **入库**：顶部拖拽小组件；其他入库方式（粘贴/手动）与库存管理（更新库存/收藏库存/回收站）分组大按钮；本地文件夹自动扫描（每个带 `SKILL.md` 的子文件夹自动识别分类）、
  拖拽文件/文件夹、粘贴 GitHub 链接或全文、手动填写；入库前一张确认页看清
  识别结果，重复的提示更新，识别错了点一下改分类。
- **同步（个人隐私）**：点左下角同步卡片（手机顶栏胶囊）打开弹窗——
  - **GitHub Gist 私密同步**：填你自己的 GitHub Personal Access Token（仅需
    `gist` 权限），自动在你账号下创建/关联私密 Gist
    `skill-warehouse-data.json`，电脑和手机填同一个 Token 即可双向同步。
    Token 只存在设备本地，不上传任何第三方服务器。
  - **本地备份**：一键导出 / 导入 JSON，数据随时可迁移。
- **用起来**：详情页复制安装命令/全文、一键装到 agent 的 skills 目录。
- **更新提醒**：带 GitHub 来源的 skill 可检查新版。
- **快速收藏**：任意页面粘贴链接即弹出入库确认。
- **使用记录**：复制/安装会记次数和最近使用，常用排前面，没用过的单独列出。
- **回收站**：删除先进回收站，可恢复或彻底删除；删除时也有撤销提示。
- **问 Muse**：详情页「问 Muse」把 skill 上下文打包复制并打开 Muse，
  粘贴发送即可。这是跳转，不是内嵌聊天，不用 API 冒充。

界面：蓝色调、苹果式、干净简洁。手机底部入口，电脑左侧导航。

## 1 分钟申请 GitHub Token 开启多端同步

1. 打开 GitHub，点右上角头像 → **Settings**。
2. 左侧最底部 **Developer settings** → **Personal access tokens** →
   **Tokens (classic)**。
3. 点 **Generate new token (classic)**，Note 随便写（如 `skill-vault`），
   有效期按自己习惯选，权限**只勾 `gist`**，点 Generate。
4. 复制生成的 Token（只显示一次）。
5. 在电脑端打开 Skill 仓库，点左下角同步卡片 → 粘贴 Token →
   「保存 Token 并立即同步」。第一次会自动创建私密 Gist。
6. 手机端同样粘贴同一个 Token 同步，两边就是同一份仓库了。

> Token 相当于你 Gist 的钥匙：只勾 `gist` 权限、不要发给别人、不要写进代码。
> 怀疑泄露时在 GitHub 同一页面点 Delete 吊销，再生成新的。

## 本地运行

```bash
npm install
npm run dev        # 浏览器里跑（http://localhost:5173）
npm run build      # 构建网页版到 dist/（含 PWA）
npm run electron   # 先 npm run build，再以桌面 app 打开
```

## 下载与安装

到仓库的 **Releases** 页面下载对应平台安装包（推送 `v*` tag 后由
GitHub Actions 自动构建，见 `.github/workflows/release.yml`）。

### Windows

下载 `SkillVault-Setup-*.exe` 双击安装（可改安装目录），或用便携版免安装。
未做代码签名，首次运行弹 SmartScreen 时点「更多信息 → 仍要运行」。

本地自己打包（在 Windows 上）：

```powershell
npm install
npm run dist:win   # 输出到 release/
```

### macOS

下载 `SkillVault-*.dmg`，打开后把 SkillVault 拖进「应用程序」。
未做 Apple 签名/公证，首次打开如被拦截：右键点 app →「打开」，
或在「系统设置 → 隐私与安全性」里点「仍要打开」。

本地自己打包（在 Mac 上）：`npm install && npm run dist:mac`

### Android

下载 `app-debug.apk` 安装，系统提示时允许「安装未知应用」。

本地自己打包（需要 JDK 21 + Android SDK 34）：

```bash
npm run android:apk
# 输出 android/app/build/outputs/apk/debug/app-debug.apk
```

### iOS（PWA，免安装包）

未签名的 `.ipa` 不能直接装到 iPhone，所以 iOS 走 PWA：

1. 用 **Safari** 打开部署好的网页版地址（GitHub Pages / 任意静态托管，
   需 https）。
2. 点底部「分享」按钮 →「添加到主屏幕」→「添加」。
3. 桌面出现「Skill仓库」图标，点开就是全屏 app，离线也能打开，
   数据存本机，同步同样填 GitHub Token。

> 注意：删掉主屏幕图标前先导出备份或先 Gist 同步，避免丢数据。

## 技术方案（一套代码多端）

- 界面与逻辑：Vite + 原生 JS（无框架），`src/` 下分工：
  `style.css` 视觉系统、`interactions.js` 交互层、
  `taxonomy.js` 分类体系、`classify.js` 自动识别、
  `store.js` 本地数据层、`gist-sync.js` Gist 同步、`main.js` 整合。
- PWA：`public/manifest.webmanifest` + `public/sw.js`（离线缓存应用外壳，
  跨域 API 请求不缓存）。
- Windows / macOS：Electron + electron-builder（NSIS / portable / dmg）。
- Android：Capacitor 原生工程，Gradle 打 APK。
- 本地存储：localStorage；同步合并按 id + `updated_at` 新者胜，
  回收站条目也参与同步，删除能传到另一台。

## 数据与隐私

没有账号、没有自有服务器。数据只存设备本地；开启 Gist 同步后，
数据存在你自己 GitHub 账号的私密 Gist 里。导出备份是明文 JSON，自己保管。
检查更新只访问 GitHub 公开 API 查仓库更新时间。代码里没有任何硬编码密钥，
`.env.example` 说明了为什么不需要环境变量。

## 开源

MIT License，见 `LICENSE`。
