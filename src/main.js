// Skill 仓库主逻辑：分类 / 图谱 / 入库 / 同步，四件核心做深，界面干净。
// swarm 分工：UI=style.css，交互=interactions.js，功能=taxonomy/classify/store，本文件整合。
import './style.css';
import { TAXONOMY } from './taxonomy.js';
import { makeSkill, parseSkillMd, recognize } from './classify.js';
import { supabase, local, syncWithCloud, pushSkill, deleteCloud, exportJSON, exportFilename, importJSON } from './store.js';
import {
  showToast, deleteWithUndo, bindSheet, bindSearch, filterByQuery, highlightHTML,
  createGraph, buildGraphData, createSegmentedControl, bindGraphSearch,
  bindDropZone, bindPasteTarget, detectPasteKind, parseGitHubUrl,
  findDuplicates, showIngestReview, showIngestResult, showCategoryPicker,
  visibleCategories, showCategoryManager, showSyncSheet, bindItemMenu,
  skillContextItems, copyText, animatePageIn, staggerIn, escapeHTML as esc,
} from './interactions.js';

const app = document.getElementById('app');
let skills = local.load();
let user = null;
let view = 'categories'; // categories | graph | add
let path = []; // [] 大类, [大类], [大类, 小分类], ['__all__'], ['__recent__'], ['__trash__']
let detailId = null;
let showLogin = false;
let graphMode = 'category';
let graph = null;
let query = '';
let syncText = supabase ? '未登录' : '本地模式';
let customCategories = JSON.parse(localStorage.getItem('skillvault.customCats') || '[]');

const alive = () => skills.filter(s => !s.deleted_at);
const trashed = () => skills.filter(s => s.deleted_at);
const detail = () => skills.find(s => s.id === detailId) || null;
function save() { local.save(skills); }
function saveCustom() { localStorage.setItem('skillvault.customCats', JSON.stringify(customCategories)); }
function taxonomyWithCustom() {
  const t = { ...TAXONOMY };
  for (const c of customCategories) if (!t[c]) t[c] = ['未分类'];
  return t;
}

// ---------- 同步（云端预留 + 文件导入导出） ----------
async function doSync() {
  if (!supabase || !user) { openSyncSheet(); return; }
  syncText = '同步中…'; render();
  try {
    const r = await syncWithCloud(alive(), user.id);
    const trash = trashed();
    skills = [...r.skills, ...trash]; save();
    syncText = '已同步 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  } catch (e) { syncText = '同步失败'; showToast('同步失败：' + e.message); }
  render();
}
function openSyncSheet() {
  showSyncSheet({
    statusText: supabase
      ? (user ? `已登录 ${user.email}，电脑手机同一份仓库` : '还没登录。先用文件导入导出同步，或登录邮箱开云同步。')
      : '本地模式：导出备份文件，另一台设备导入，就同步了。以后填 Supabase 配置可开邮箱云同步。',
    exportFilename: exportFilename(),
    onExport: () => exportJSON(skills),
    onImport: async (text) => {
      try {
        const r = importJSON(text, { mode: 'merge' });
        skills = r.skills; render();
        showIngestResult(r);
      } catch (e) { showToast(e.message); }
    },
  });
  // 登录入口收进同步 sheet 之后：未登录且配了 Supabase 时给登录按钮
  if (supabase && !user) setTimeout(() => { showLogin = true; render(); }, 50);
}

// ---------- 入库 ----------
function commitIngest(confirmed) {
  let added = 0, updated = 0;
  for (const { skill, action, duplicate } of confirmed) {
    if (action === 'update' && duplicate) {
      const i = skills.findIndex(x => x.id === duplicate.id);
      if (i >= 0) {
        skills[i] = { ...skills[i], ...skill, id: skills[i].id,
          use_count: skills[i].use_count, last_used_at: skills[i].last_used_at,
          deleted_at: null, updated_at: new Date().toISOString() };
        pushSkill(skills[i], user?.id); updated++; continue;
      }
    }
    const s = { ...skill, deleted_at: null };
    skills.push(s); pushSkill(s, user?.id); added++;
  }
  save(); render();
  showIngestResult({ added, updated, skipped: 0 });
}
function reviewIngest(list, sourceLabel) {
  if (!list.length) { showToast('没识别到可入库的内容'); return; }
  const items = findDuplicates(list, alive());
  showIngestReview({
    items, taxonomy: taxonomyWithCustom(), sourceLabel,
    onConfirm: commitIngest,
    onCancel: () => showToast('已取消入库'),
  });
}
async function ingestFiles(fileList) {
  const files = [...fileList];
  const skillMds = files.filter(f => /(^|\/)SKILL\.md$/i.test(f.webkitRelativePath || f.name));
  const out = [];
  const targets = skillMds.length ? skillMds : files.filter(f => /\.(md|txt)$/i.test(f.name));
  for (const f of targets) {
    const content = await f.text();
    const folder = (f.webkitRelativePath || '').split('/').slice(-2, -1)[0];
    const parsed = parseSkillMd(content, folder || f.name.replace(/\.(md|txt)$/i, ''));
    out.push(makeSkill({ ...parsed, content }));
  }
  reviewIngest(out, skillMds.length ? '本地文件夹扫描' : '文件');
}
function ingestText(text) {
  const t = String(text || '').trim();
  if (!t) return;
  const kind = detectPasteKind(t);
  if (kind === 'url') {
    const gh = parseGitHubUrl(t);
    const r = recognize({ url: t, name: gh ? gh.repo : undefined });
    reviewIngest([makeSkill({ name: r.name, type: r.type, category: r.category, subcategory: r.subcategory,
      description: r.description, tags: r.tags, source_url: t })], '链接收藏');
  } else {
    reviewIngest([makeSkill({ ...parseSkillMd(t), content: t })], '粘贴全文');
  }
}

// ---------- 用起来 / 使用记录 ----------
function markUsed(s) {
  s.use_count = (s.use_count || 0) + 1;
  s.last_used_at = new Date().toISOString();
  save();
}
async function copyAndMark(s, text, label) {
  if (!text) { showToast('这件没有' + label); return; }
  await copyText(text); markUsed(s); showToast('已复制' + label); render();
}
// 一键装到 agent skill 目录：浏览器/Electron 里选目标文件夹写入 SKILL.md；不支持则下载文件
async function installToAgentDir(s) {
  const content = s.content || `# ${s.name}\n\n${s.description || ''}\n`;
  const folderName = s.name.replace(/[^\w\-]+/g, '-').replace(/^-+|-+$/g, '') || 'skill';
  if (window.showDirectoryPicker) {
    try {
      const root = await window.showDirectoryPicker();
      const dir = await root.getDirectoryHandle(folderName, { create: true });
      const fh = await dir.getFileHandle('SKILL.md', { create: true });
      const w = await fh.createWritable(); await w.write(content); await w.close();
      markUsed(s); showToast(`已装到 ${folderName}/SKILL.md`); render();
      return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  const blob = new Blob([content], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'SKILL.md'; a.click();
  URL.revokeObjectURL(a.href);
  markUsed(s);
  showToast('已下载 SKILL.md，放进 agent 的 skills 文件夹即可');
  render();
}

// ---------- 更新提醒：查 GitHub 来源新版 ----------
async function checkUpdates(silent = false) {
  const targets = alive().filter(s => parseGitHubUrl(s.source_url || ''));
  if (!targets.length) { if (!silent) showToast('没有带 GitHub 来源的 skill，先补链接'); return; }
  let found = 0;
  for (const s of targets) {
    const gh = parseGitHubUrl(s.source_url);
    try {
      const res = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) continue;
      const data = await res.json();
      const pushed = data.pushed_at;
      s.update_available = !!(pushed && s.source_updated_at && pushed > s.source_updated_at);
      if (!s.source_updated_at) s.source_updated_at = pushed;
      if (s.update_available) found++;
    } catch { /* 离线跳过 */ }
  }
  save(); render();
  if (!silent || found) showToast(found ? `${found} 件有新版，详情里能看到` : '都已是最新');
}

// ---------- 问 Muse（跳转，不是内嵌） ----------
function askClaude(s) {
  const q = `帮我看看这个 skill 怎么用、值不值得装：\n名字：${s.name}\n类型：${s.type} · ${s.category}/${s.subcategory}\n说明：${s.description || '无'}\n来源：${s.source_url || '无'}\n安装命令：${s.install_cmd || '无'}`;
  copyText(q);
  showToast('问题已复制，正在打开 Muse，粘贴发送即可');
  window.open('https://muse.ai', '_blank');
}

// ---------- 删除 / 回收站 ----------
function trashSkill(s) {
  const prev = { ...s };
  s.deleted_at = new Date().toISOString(); save(); detailId = null; render();
  deleteWithUndo({
    message: `「${s.name}」已进回收站`,
    onUndo: () => { Object.assign(s, prev); save(); render(); },
    onCommit: () => { deleteCloud(s.id, user?.id); },
  });
}
function restoreSkill(s) { s.deleted_at = null; save(); render(); showToast('已恢复'); }
function purgeSkill(s) {
  skills = skills.filter(x => x.id !== s.id); save(); render();
  deleteCloud(s.id, user?.id); showToast('已彻底删除');
}

// ---------- 视图 ----------
function header() {
  const upd = alive().filter(s => s.update_available).length;
  return `<header>
    <div class="title">Skill 仓库</div>
    <div class="sync" id="syncBtn" title="同步 / 备份">${esc(syncText)}${upd ? ` · ${upd} 件有新版` : ''}</div>
    ${supabase ? (user ? `<button class="ghost" id="logoutBtn">退出</button>` : `<button class="ghost" id="loginBtn">邮箱登录</button>`) : ''}
  </header>`;
}
function nav() {
  const item = (v, label) => `<button class="navitem ${view === v ? 'on' : ''}" data-view="${v}">${label}</button>`;
  return `<nav>${item('categories', '分类')}${item('graph', '图谱')}${item('add', '入库')}</nav>`;
}
const backBar = t => `<div class="backbar"><button class="ghost" id="backBtn">‹ 返回</button><span>${esc(t)}</span></div>`;

function skillCard(s) {
  const meta = [`${s.type} · ${s.category}/${s.subcategory}`];
  if (s.use_count) meta.push(`用过 ${s.use_count} 次`);
  if (s.update_available) meta.push('有新版');
  return `<button class="card" data-detail="${s.id}">
    <div class="card-name">${highlightHTML(s.name, query)}</div>
    <div class="card-desc">${highlightHTML(s.description || s.type, query)}</div>
    <div class="card-meta">${esc(meta.join(' · '))}</div></button>`;
}
const skillList = list => list.length ? list.map(skillCard).join('') : `<p class="empty">这里还没有 Skill。</p>`;

function categoriesView() {
  const list = alive();
  let body = '';
  if (path.length === 0) {
    const cats = visibleCategories(taxonomyWithCustom(), list, customCategories);
    const recent = list.filter(s => s.last_used_at).length;
    body = `<div class="search"><input id="q" placeholder="搜 Skill，名字、说明、标签" value="${esc(query)}" /></div>
      <div id="searchResult">${query ? skillList(filterByQuery(list, query)) : ''}</div>
      <button class="row big" data-path="__all__"><span>全部 Skill</span><span class="count">${list.length}</span></button>
      ${recent ? `<button class="row" data-path="__recent__"><span>常用</span><span class="count">${recent}</span></button>` : ''}
      ${cats.map(c => `<button class="row" data-cat="${esc(c.name)}"><span>${esc(c.name)}</span><span class="count">${c.count}</span></button>`).join('')}
      ${!list.length ? `<p class="empty">仓库还是空的，去「入库」放第一件吧。</p>` : ''}
      <button class="row" data-path="__trash__"><span>回收站</span><span class="count">${trashed().length}</span></button>
      <p class="empty" style="font-size:12px">长按分类可改名 / 删除 / 新增自定义分类</p>`;
  } else if (path[0] === '__all__') {
    body = backBar('全部 Skill') + skillList([...list].sort((a, b) => a.name.localeCompare(b.name)));
  } else if (path[0] === '__recent__') {
    const used = list.filter(s => s.last_used_at).sort((a, b) => (b.use_count || 0) - (a.use_count || 0));
    const unused = list.filter(s => !s.last_used_at);
    body = backBar('常用') + skillList(used) +
      (unused.length ? `<p class="section-label">没用过（${unused.length}）</p>` + skillList(unused) : '');
  } else if (path[0] === '__trash__') {
    body = backBar('回收站') + (trashed().length ? trashed().map(s => `
      <div class="card"><div class="card-name">${esc(s.name)}</div>
      <div class="card-meta">${esc(s.category)}/${esc(s.subcategory)} · 删除于 ${esc((s.deleted_at || '').slice(0, 10))}</div>
      <button class="ghost" data-restore="${s.id}">恢复</button>
      <button class="danger" data-purge="${s.id}">彻底删除</button></div>`).join('')
      : `<p class="empty">回收站是空的。</p>`);
  } else if (path.length === 1) {
    const subs = [...new Set(list.filter(s => s.category === path[0]).map(s => s.subcategory))];
    body = backBar(path[0]) +
      `<button class="row big" data-sub="*"><span>全部${esc(path[0])}</span><span class="count">${list.filter(s => s.category === path[0]).length}</span></button>` +
      subs.map(su => `<button class="row" data-sub="${esc(su)}"><span>${esc(su)}</span><span class="count">${list.filter(s => s.category === path[0] && s.subcategory === su).length}</span></button>`).join('');
  } else {
    const l = list.filter(s => s.category === path[0] && (path[1] === '*' || s.subcategory === path[1]));
    body = backBar(path[1] === '*' ? path[0] : path[1]) + skillList(l);
  }
  return `<main>${body}</main>`;
}

function addView() {
  return `<main>
    <section class="panel"><h2>快速收藏</h2>
      <p>粘贴 GitHub 链接、分享文本或 SKILL.md 全文，自动识别分类。也可以直接在任意页面粘贴链接。</p>
      <textarea id="paste" rows="4" placeholder="粘贴链接或全文"></textarea>
      <button class="primary" id="pasteBtn">识别并入库</button>
    </section>
    <section class="panel"><h2>本地文件夹扫描</h2>
      <p>选你装 Skill 的文件夹，里面每个带 SKILL.md 的子文件夹自动识别；重复的会提示更新，不重复入。</p>
      <label class="primary btn">选择本地 Skill 文件夹<input type="file" id="folderInput" webkitdirectory multiple hidden /></label>
    </section>
    <section class="panel"><h2>拖拽 / 选文件</h2>
      <div id="drop" class="drop">把 SKILL.md、文件夹拖到这里</div>
      <label class="ghost btn">选文件<input type="file" id="fileInput" multiple hidden /></label>
    </section>
    <section class="panel"><h2>手动填写</h2>
      <input id="mName" placeholder="名字" /><input id="mDesc" placeholder="一句话说明" />
      <input id="mUrl" placeholder="来源链接（可选）" />
      <button class="primary" id="manualBtn">识别并入库</button>
    </section>
    <section class="panel"><h2>备份与更新</h2>
      <p>一键导出备份，另一台设备导入即同步；检查带 GitHub 来源的 skill 有没有新版。</p>
      <button class="ghost" id="backupBtn">导出备份 / 导入恢复</button>
      <button class="ghost" id="checkUpdBtn">检查更新</button>
    </section></main>`;
}

function graphView() {
  return `<main class="graphmain">
    <div class="search" style="position:relative;z-index:2"><input id="gq" placeholder="搜节点，高亮定位" /></div>
    <div id="graphSeg"></div>
    <canvas id="graph"></canvas>
    <p class="hint">点节点看详情，双击打开，拖动平移，滚轮/双指缩放。</p></main>`;
}

function detailView(s) {
  return `<div class="sheet-wrap" id="detailWrap"><div class="sheet" id="detailSheet">
    <button class="ghost" id="closeDetail">‹ 返回</button>
    <h2>${esc(s.name)}</h2>
    <p class="card-meta">${esc(s.type)} · ${esc(s.category)}/${esc(s.subcategory)}${s.tags?.length ? ' · ' + s.tags.map(esc).join(' ') : ''}</p>
    <p class="card-meta">${s.use_count ? `用过 ${s.use_count} 次 · 最近 ${esc((s.last_used_at || '').slice(0, 10))}` : '还没用过'}${s.update_available ? ' · 来源有新版' : ''}</p>
    <p>${esc(s.description)}</p>
    ${s.source_url ? `<p><a href="${esc(s.source_url)}" target="_blank">${esc(s.source_url)}</a></p>` : ''}
    ${s.install_cmd ? `<pre>${esc(s.install_cmd)}</pre>` : ''}
    <div>
      ${s.install_cmd ? `<button class="primary" id="copyInstall">复制安装命令</button>` : ''}
      ${s.content ? `<button class="ghost" id="copyContent">复制全文</button>` : ''}
      <button class="ghost" id="installDir">一键装到 agent 目录</button>
      <button class="ghost" id="changeCat">改分类</button>
      <button class="ghost" id="askClaude">问 Muse</button>
    </div>
    <p class="empty" style="font-size:12px">「问 Muse」会复制问题并打开 Muse（跳转，不是内嵌聊天），粘贴发送即可。</p>
    ${s.content ? `<pre class="content">${esc(s.content.slice(0, 8000))}</pre>` : ''}
    <button class="danger" id="delBtn">删除（进回收站）</button>
  </div></div>`;
}

function loginView() {
  return `<div class="sheet-wrap" id="loginWrap"><div class="sheet" id="loginSheet">
    <button class="ghost" id="closeLogin">‹ 返回</button>
    <h2>邮箱登录</h2>
    <p>登录后电脑和手机共用同一份仓库。没账号先注册，邮箱会收到确认信（看 Supabase 设置）。</p>
    <input id="email" type="email" placeholder="邮箱" autocomplete="email" />
    <input id="password" type="password" placeholder="密码" autocomplete="current-password" />
    <button class="primary" id="doLogin">登录</button>
    <button class="ghost" id="doSignup">注册新账号</button>
  </div></div>`;
}

function render() {
  if (graph) { graph.destroy(); graph = null; }
  app.innerHTML = header() +
    (view === 'categories' ? categoriesView() : view === 'graph' ? graphView() : addView()) +
    nav() + (detail() ? detailView(detail()) : '') + (showLogin ? loginView() : '');
  bind();
  const main = app.querySelector('main');
  if (main) { animatePageIn(main, { direction: 'fade' }); staggerIn(main, '.row, .card'); }
  if (view === 'graph') setupGraph();
}

function setupGraph() {
  const canvas = document.getElementById('graph');
  if (!canvas) return;
  const data = buildGraphData(alive(), { mode: graphMode });
  graph = createGraph(canvas, {
    ...data,
    onNodeOpen: (node) => {
      if (node.kind === 'skill') { detailId = node.id; render(); }
      else if (graphMode === 'category') { view = 'categories'; path = [node.label]; render(); }
    },
  });
  const seg = createSegmentedControl({
    options: [{ value: 'category', label: '按分类' }, { value: 'tag', label: '按标签' }],
    value: graphMode,
    onChange: (v) => { graphMode = v; render(); },
  });
  document.getElementById('graphSeg')?.appendChild(seg.el);
  const gq = document.getElementById('gq');
  if (gq) bindGraphSearch(gq, graph);
}

// ---------- 分类管理 ----------
function openCategoryManager() {
  const cats = visibleCategories(taxonomyWithCustom(), alive(), customCategories);
  showCategoryManager({
    categories: cats.map(c => ({ name: c.name, count: c.count, builtin: c.name in TAXONOMY })),
    onAdd: (name) => { if (!customCategories.includes(name)) { customCategories.push(name); saveCustom(); } render(); },
    onRename: (oldName, newName) => {
      skills.forEach(s => { if (s.category === oldName) s.category = newName; });
      customCategories = customCategories.map(c => c === oldName ? newName : c);
      if (!(newName in TAXONOMY) && !customCategories.includes(newName)) customCategories.push(newName);
      saveCustom(); save(); render();
    },
    onDelete: (name) => {
      skills.forEach(s => { if (s.category === name) { s.category = '工具'; s.subcategory = '效率工具'; } });
      customCategories = customCategories.filter(c => c !== name);
      saveCustom(); save(); render();
    },
  });
}

// ---------- 事件绑定 ----------
function bind() {
  const $ = id => document.getElementById(id);
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { view = b.dataset.view; if (view === 'categories') path = []; render(); });
  document.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { path = [b.dataset.cat]; render(); });
  document.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => { path = [path[0], b.dataset.sub]; render(); });
  document.querySelectorAll('[data-path]').forEach(b => b.onclick = () => { path = [b.dataset.path]; render(); });
  document.querySelectorAll('[data-detail]').forEach(b => b.onclick = () => { detailId = b.dataset.detail; render(); });
  document.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => restoreSkill(skills.find(s => s.id === b.dataset.restore)));
  document.querySelectorAll('[data-purge]').forEach(b => b.onclick = () => purgeSkill(skills.find(s => s.id === b.dataset.purge)));
  if ($('backBtn')) $('backBtn').onclick = () => { path.pop(); render(); };
  if ($('q')) bindSearch($('q'), {
    onQuery: (q) => {
      query = q;
      const box = $('searchResult');
      if (box) { box.innerHTML = q ? skillList(filterByQuery(alive(), q)) : ''; bindDetailClicks(); }
    },
    onSubmit: (q) => { const first = filterByQuery(alive(), q)[0]; if (first) { detailId = first.id; render(); } },
  });
  // 长按 skill 卡片：快捷菜单
  bindItemMenu(app, {
    selector: '[data-detail]',
    getItems: (el) => skillContextItems(skills.find(s => s.id === el.dataset.detail)),
    onAction: (id, el) => {
      const s = skills.find(x => x.id === el.dataset.detail);
      if (!s) return;
      if (id === 'copy-install') copyAndMark(s, s.install_cmd, '安装命令');
      else if (id === 'copy-name') copyText(s.name).then(() => showToast('已复制名字'));
      else if (id === 'change-category') changeCategory(s);
      else if (id === 'delete') trashSkill(s);
    },
  });
  // 长按分类行：管理分类
  bindItemMenu(app, {
    selector: '[data-cat]',
    getItems: () => [{ id: 'manage', label: '管理分类（改名/删除/新增）' }],
    onAction: () => openCategoryManager(),
  });
  if ($('folderInput')) $('folderInput').onchange = e => ingestFiles(e.target.files);
  if ($('fileInput')) $('fileInput').onchange = e => ingestFiles(e.target.files);
  if ($('drop')) bindDropZone($('drop'), { onFiles: ingestFiles, onText: ingestText });
  if ($('pasteBtn')) $('pasteBtn').onclick = () => { ingestText($('paste').value); $('paste').value = ''; };
  if ($('manualBtn')) $('manualBtn').onclick = () => {
    if (!$('mName').value.trim()) { showToast('先填名字'); return; }
    const r = recognize({ name: $('mName').value.trim(), text: $('mDesc').value.trim(), url: $('mUrl').value.trim() });
    reviewIngest([makeSkill({ name: r.name, type: r.type, category: r.category, subcategory: r.subcategory,
      description: $('mDesc').value.trim() || r.description, tags: r.tags, source_url: $('mUrl').value.trim() })], '手动填写');
  };
  if ($('backupBtn')) $('backupBtn').onclick = openSyncSheet;
  if ($('checkUpdBtn')) $('checkUpdBtn').onclick = () => checkUpdates(false);
  // 详情 sheet
  const s = detail();
  if (s && $('detailWrap')) {
    bindSheet($('detailWrap'), $('detailSheet'), { onClose: () => { detailId = null; render(); } });
    if ($('closeDetail')) $('closeDetail').onclick = () => { detailId = null; render(); };
    if ($('copyInstall')) $('copyInstall').onclick = () => copyAndMark(s, s.install_cmd, '安装命令');
    if ($('copyContent')) $('copyContent').onclick = () => copyAndMark(s, s.content, '全文');
    if ($('installDir')) $('installDir').onclick = () => installToAgentDir(s);
    if ($('changeCat')) $('changeCat').onclick = () => changeCategory(s);
    if ($('askClaude')) $('askClaude').onclick = () => askClaude(s);
    if ($('delBtn')) $('delBtn').onclick = () => trashSkill(s);
  }
  if ($('syncBtn')) $('syncBtn').onclick = doSync;
  if ($('loginBtn')) $('loginBtn').onclick = () => { showLogin = true; render(); };
  if ($('logoutBtn')) $('logoutBtn').onclick = async () => { await supabase.auth.signOut(); user = null; syncText = '未登录'; render(); };
  if (showLogin && $('loginWrap')) {
    bindSheet($('loginWrap'), $('loginSheet'), { onClose: () => { showLogin = false; render(); } });
    if ($('closeLogin')) $('closeLogin').onclick = () => { showLogin = false; render(); };
    const auth = async mode => {
      const email = $('email').value.trim(), password = $('password').value;
      const { data, error } = mode === 'up'
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password });
      if (error) { showToast(error.message); return; }
      if (mode === 'up' && !data.session) { showToast('注册成功，去邮箱点确认信再登录'); return; }
      user = data.user; showLogin = false; showToast('登录成功'); doSync();
    };
    if ($('doLogin')) $('doLogin').onclick = () => auth('in');
    if ($('doSignup')) $('doSignup').onclick = () => auth('up');
  }
}
function bindDetailClicks() {
  document.querySelectorAll('#searchResult [data-detail]').forEach(b =>
    b.onclick = () => { detailId = b.dataset.detail; render(); });
}
function changeCategory(s) {
  showCategoryPicker({
    taxonomy: taxonomyWithCustom(),
    title: `「${s.name}」改到哪个分类`,
    onPick: ({ category, subcategory }) => {
      s.category = category; s.subcategory = subcategory;
      s.updated_at = new Date().toISOString();
      save(); pushSkill(s, user?.id); render(); showToast('已改分类');
    },
  });
}

// 全局粘贴快速收藏（不在输入框里时）
bindPasteTarget(document, {
  shouldHandle: (e) => !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || ''),
  onText: (text) => { if (detectPasteKind(text) === 'url') ingestText(text); },
  onFiles: ingestFiles,
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) {
    e.preventDefault();
    if (view !== 'categories') { view = 'categories'; path = []; render(); }
    document.getElementById('q')?.focus();
  }
  if (e.key === 'Escape' && detailId) { detailId = null; render(); }
});

// ---------- 启动 ----------
(async () => {
  render();
  checkUpdates(true);
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    user = data.session?.user || null;
    if (user) doSync(); else { syncText = '未登录'; render(); }
    supabase.auth.onAuthStateChange((_e, session) => { user = session?.user || null; });
    setInterval(() => { if (user) doSync(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && user) doSync(); });
  }
})();
