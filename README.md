# Skill 仓库（SkillVault）

把你的 Skill 收进一个干净的仓库：分类、图谱、入库、双端同步，就四件事。

先自己玩，好用可商业时再发放。当前版本不用注册、不用后端，数据存本机；
代码已预留邮箱登录 + 云同步接口（Supabase），以后填配置即可开启。

## 功能

- **分类**：按用途一步步往下点（大类 → 小分类 → Skill），只显示有货的分类，
  空分类不占地方；搜索直达；长按分类可改名、删除、新增自定义分类。
- **图谱**：Obsidian 式关系网，可按分类 / 标签切换，点节点看详情，
  搜索高亮定位，拖动、缩放、双击打开。
- **入库**：本地文件夹自动扫描（每个带 `SKILL.md` 的子文件夹自动识别分类）、
  拖拽文件/文件夹、粘贴 GitHub 链接或全文、手动填写；入库前一张确认页看清
  识别结果，重复的提示更新，识别错了点一下改分类。
- **同步**：自己玩版用导出/导入备份文件在电脑和手机间同步；
  预留 Supabase 邮箱登录云同步（见下）。
- **用起来**：详情页复制安装命令/全文、一键装到 agent 的 skills 目录
  （选文件夹写入 `SKILL.md`，不支持的浏览器改为下载）。
- **更新提醒**：带 GitHub 来源的 skill 可检查新版（入库页「检查更新」，
  启动时也会静默检查）。
- **快速收藏**：任意页面粘贴链接即弹出入库确认；入库页粘贴分享文本也行。
- **备份**：一键导出 JSON 备份，导入合并恢复（按 id 合并、新者胜）。
- **使用记录**：复制/安装会记次数和最近使用，分类页「常用」按次数排，
  没用过的单独列出。
- **回收站**：删除先进回收站，可恢复或彻底删除；删除时也有撤销提示。
- **问 Muse**：详情页「问 Muse」把 skill 上下文打包复制并打开 Muse，
  粘贴发送即可。这是跳转，不是内嵌聊天（Muse 目前没有给第三方 app
  嵌入聊天的 SDK），不用 API 冒充。

界面：蓝色调、苹果式、干净简洁。手机底部三入口，电脑左侧导航。

## 技术方案（一套代码双端）

- 界面与逻辑：Vite + 原生 JS（无框架），`src/` 下分工：
  `style.css` 视觉系统、`interactions.js` 交互层、
  `taxonomy.js` 分类体系（14 大类 / 130 小分类）、
  `classify.js` 自动识别、`store.js` 数据层与同步适配器、`main.js` 整合。
- Windows：Electron + electron-builder（NSIS 安装包 / portable 便携版 / zip）。
- 安卓：Capacitor 生成原生工程，Gradle 打 APK。
- 本地存储：localStorage（自己玩阶段够用）；同步接口 `SyncAdapter`
  已抽象，本地实现与 Supabase 实现同一套接口。

## 本地运行

```bash
npm install
npm run dev        # 浏览器里跑（http://localhost:5173）
npm run electron   # 先 npm run build，再以桌面 app 打开
```

## 打安装包

```bash
# Windows（在 Windows 上，或用 GitHub Actions 云端构建）
npm run dist:win        # NSIS 安装包 + portable 便携版，输出到 release/

# 安卓（需要 JDK 21 + Android SDK 34）
npx cap add android     # 首次生成 android/ 工程
npm run android:apk     # 输出 android/app/build/outputs/apk/debug/app-debug.apk
```

仓库带 GitHub Actions 工作流 `.github/workflows/build.yml`：
推到 GitHub 后手动触发或打 tag，云端自动构建 Windows 安装包和安卓 APK，
产物在 Actions 的 Artifacts 里下载。开源发放时用这个最省事。

注意：安装包未做代码签名。Windows 首次运行会弹 SmartScreen 提示，
点「更多信息 → 仍要运行」；安卓装 APK 需允许「安装未知应用」。
上商店/消除提示再考虑签名证书与开发者账号。

## 开启邮箱登录 + 云同步（以后发放时）

1. 在 [supabase.com](https://supabase.com) 建免费项目。
2. 在项目 SQL Editor 执行 `supabase/schema.sql`（建表 + RLS 按用户隔离）。
3. 复制 `.env.example` 为 `.env`，填项目 URL 和 anon key
   （anon key 是公开钥匙，靠 RLS 保护数据；不要把 service_role key 放进 app）。
4. 重新构建。app 顶栏出现「邮箱登录」，登录后电脑手机同一份仓库，
   30 秒自动同步。未填配置时自动本地模式，不影响自己玩。

## 数据与隐私

自己玩版数据只存设备本地（localStorage），不上传任何服务器。
导出备份是明文 JSON，自己保管。检查更新只访问 GitHub 公开 API 查仓库更新时间。

## 开源

MIT License，见 `LICENSE`。
