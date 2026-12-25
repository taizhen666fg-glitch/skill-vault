// Skill 仓库（最后一版同步）：仓库 / 入库 / 图谱 / 灵感四入口，无登录。
// 同步收左下角（桌面侧栏底 / 手机顶栏胶囊）Gist 弹窗；深色/浅色切换。
// 合集→子技能、场景模糊搜索、灵感树状图、最近收藏/入库合并按钮、
// 入库分组按钮、图谱防重叠预览卡、Ctrl+K、详情结构化。
import './style.css';
import { TAXONOMY } from './taxonomy.js';
import { makeSkill, parseSkillMd, recognize, extractScene, SCENE_SYNONYMS, newId } from './classify.js';
import { local, exportJSON, exportFilename, importJSON, loadIdeas, saveIdeas, mergeIdeas } from './store.js';
import { gistConfig, gistSync, GIST_FILENAME } from './gist-sync.js';
import {
  showToast, deleteWithUndo, bindSheet, bindSearch, highlightHTML,
  createGraph, buildGraphData, createSegmentedControl, bindGraphSearch,
  bindDropZone, bindPasteTarget, detectPasteKind, parseGitHubUrl,
  findDuplicates, showIngestReview, showIngestResult, showCategoryPicker,
  visibleCategories, showCategoryManager, bindItemMenu,
  skillContextItems, copyText, animatePageIn, staggerIn, escapeHTML as esc,
} from './interactions.js';

const app = document.getElementById('app');
let skills = local.load();
let ideas = loadIdeas();
let view = 'warehouse'; // warehouse | add | graph | ideas
let path = []; // [] | [大类] | [大类,小分类] | ['__all__'|'__fav__'|'__trash__'|'__collection__', id?]
let detailId = null;
let showSync = false, showPalette = false;
let graphMode = 'category', graph = null;
let query = '', paletteQuery = '', collectionQuery = '', collectionTag = '';
let recentOpen = false, addPanel = ''; // paste | manual
let ideaId = null, ideaStatusFilter = '';
let treeView = { x: 20, y: 20, k: 1 };
let syncText = gistConfig.token ? 'Gist 同步已开启' : '本地模式 · 点我同步';
let customCategories = JSON.parse(localStorage.getItem('skillvault.customCats') || '[]');
let theme = localStorage.getItem('skillvault.theme') ||
  (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
document.documentElement.dataset.theme = theme;

const alive = () => skills.filter(s => !s.deleted_at);
const topLevel = () => alive().filter(s => !s.parent_id);
const childrenOf = id => alive().filter(s => s.parent_id === id);
const trashed = () => skills.filter(s => s.deleted_at);
const detail = () => skills.find(s => s.id === detailId) || null;
function save() { local.save(skills); }
function saveIdeasAll() { saveIdeas(ideas); }
function taxonomyWithCustom() {
  const t = { ...TAXONOMY };
  for (const c of customCategories) if (!t[c]) t[c] = ['未分类'];
  return t;
}
function logHistory(s, text) {
  s.history = [...(s.history || []), { at: new Date().toISOString(), text }].slice(-30);
}

// ---------- 场景模糊搜索 ----------
function sceneSearch(list, q) {
  const queryText = String(q || '').trim().toLowerCase();
  if (!queryText) return list.map(s => ({ s, hit: '' }));
  const terms = new Set([queryText, ...queryText.split(/\s+/)]);
  for (const [scene, words] of Object.entries(SCENE_SYNONYMS))
    if (queryText.includes(scene) || words.some(w => queryText.includes(w.toLowerCase()))) {
      terms.add(scene); words.forEach(w => terms.add(w.toLowerCase()));
    }
  // 中文双字组
  const han = queryText.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i + 1 < han.length; i++) terms.add(han.slice(i, i + 2));
  const out = [];
  for (const s of list) {
    const fields = [s.name, s.description, s.scene, ...(s.scene_keywords || []),
      ...(s.tags || []), s.category, s.subcategory, s.type];
    const hay = fields.filter(Boolean).join(' ').toLowerCase();
    let score = 0, hit = '';
    for (const t of terms) if (t && hay.includes(t)) {
      score += t === queryText ? 10 : t.length;
      if (!hit && (s.scene_keywords || []).some(k => k.toLowerCase() === t)) hit = t;
      else if (!hit && s.scene?.toLowerCase().includes(t)) hit = t;
    }
    if (score) out.push({ s, hit: hit || queryText, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---------- 同步 Gist + 备份（含灵感） ----------
async function doSync() {
  if (!gistConfig.token) { showSync = true; render(); return; }
  syncText = '同步中…'; render();
  try {
    const r = await gistSync({
      localSkills: skills,
      makePayload: list => JSON.parse(exportJSON(list, ideas)),
      parsePayload: text => { const d = JSON.parse(text); if (Array.isArray(d.ideas)) ideas = mergeIdeas(d.ideas); return d.skills || []; },
    });
    skills = r.skills; save();
    syncText = '已同步 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    showToast('已和 GitHub Gist 同步');
  } catch (e) { syncText = '同步失败'; showToast(e.message); }
  render();
}
function syncView() {
  const last = gistConfig.lastSync ? new Date(gistConfig.lastSync).toLocaleString('zh-CN') : '还没同步过';
  return `<div class="sheet-wrap" id="syncWrap"><div class="sheet" id="syncSheet">
    <button class="ghost" id="closeSync">‹ 返回</button>
    <h2>同步与备份</h2>
    <p>不用注册账号，打开即用。填你自己的 GitHub Token（仅 gist 权限），自动创建/关联私密 Gist
    （${GIST_FILENAME}），电脑手机填同一个 Token 双向同步，灵感也一起同步。Token 只存本机。</p>
    <p class="card-meta">上次同步：${esc(last)}${gistConfig.gistId ? ' · 已关联私密 Gist' : ''}</p>
    <input id="gistToken" type="password" placeholder="GitHub Personal Access Token（gist 权限）" value="${esc(gistConfig.token)}" autocomplete="off" />
    <button class="primary" id="gistSyncBtn">保存 Token 并立即同步</button>
    ${gistConfig.token ? '<button class="ghost" id="gistClearBtn">清除本机 Token</button>' : ''}
    <p class="card-meta">申请：GitHub 头像 → Settings → Developer settings → Personal access tokens → Tokens (classic)，只勾 gist。</p>
    <h2>本地备份</h2>
    <button class="ghost" id="exportBtn">一键导出 JSON 备份</button>
    <label class="ghost btn">一键导入 JSON 备份<input type="file" id="importInput" accept=".json,application/json" hidden /></label>
  </div></div>`;
}

// ---------- 入库 ----------
function commitIngest(confirmed) {
  let added = 0, updated = 0;
  // 大型技能库（>20 子技能）默认合集主卡片 + 子技能，不平铺
  const fresh = confirmed.filter(c => c.action !== 'update');
  let parent = null;
  if (fresh.length > 20) {
    parent = makeSkill({ name: fresh[0].skill.collectionName || '导入的技能合集', type: '合集',
      category: 'AI模型', subcategory: 'Skill合集', is_collection: true, child_count: fresh.length,
      description: `合集，共 ${fresh.length} 个子技能，点开在合集里搜。` });
    skills.push({ ...parent, deleted_at: null }); added++;
  }
  for (const { skill, action, duplicate } of confirmed) {
    if (action === 'update' && duplicate) {
      const i = skills.findIndex(x => x.id === duplicate.id);
      if (i >= 0) {
        skills[i] = { ...skills[i], ...skill, id: skills[i].id, favorite: skills[i].favorite,
          use_count: skills[i].use_count, last_used_at: skills[i].last_used_at,
          deleted_at: null, updated_at: new Date().toISOString() };
        logHistory(skills[i], '更新库存'); updated++; continue;
      }
    }
    const s = { ...skill, deleted_at: null, parent_id: parent ? parent.id : (skill.parent_id || null) };
    logHistory(s, '入库'); skills.push(s); added++;
  }
  save(); render(); showIngestResult({ added, updated, skipped: 0 });
}
function reviewIngest(list, sourceLabel) {
  if (!list.length) { showToast('没识别到可入库的内容'); return; }
  showIngestReview({ items: findDuplicates(list, alive()), taxonomy: taxonomyWithCustom(),
    sourceLabel, onConfirm: commitIngest, onCancel: () => showToast('已取消入库') });
}
async function ingestFiles(fileList) {
  const files = [...fileList];
  const skillMds = files.filter(f => /(^|\/)SKILL\.md$/i.test(f.webkitRelativePath || f.name));
  const out = [];
  const targets = skillMds.length ? skillMds : files.filter(f => /\.(md|txt)$/i.test(f.name));
  const rootName = (targets[0]?.webkitRelativePath || '').split('/')[0];
  for (const f of targets) {
    const content = await f.text();
    const parts = (f.webkitRelativePath || '').split('/');
    const folder = parts.slice(-2, -1)[0];
    const parsed = parseSkillMd(content, folder || f.name.replace(/\.(md|txt)$/i, ''));
    out.push(makeSkill({ ...parsed, content, collectionName: rootName,
      files: files.filter(x => (x.webkitRelativePath || '').includes('/' + folder + '/'))
        .map(x => x.webkitRelativePath.split('/').pop()) }));
  }
  reviewIngest(out, skillMds.length ? '本地文件夹扫描' : '文件');
}
function ingestText(text) {
  const t = String(text || '').trim(); if (!t) return;
  if (detectPasteKind(t) === 'url') {
    const gh = parseGitHubUrl(t); const r = recognize({ url: t, name: gh ? gh.repo : undefined });
    reviewIngest([makeSkill({ name: r.name, type: r.type, category: r.category, subcategory: r.subcategory,
      description: r.description, tags: r.tags, scene: r.scene, scene_keywords: r.scene_keywords, source_url: t })], '链接收藏');
  } else reviewIngest([makeSkill({ ...parseSkillMd(t), content: t })], '粘贴全文');
}

// ---------- 用起来 / 更新 / 问 Muse / 删除 ----------
function markUsed(s) { s.use_count = (s.use_count || 0) + 1; s.last_used_at = new Date().toISOString(); save(); }
async function copyAndMark(s, text, label) {
  if (!text) { showToast('这件没有' + label); return; }
  await copyText(text); markUsed(s); showToast('已复制' + label); render();
}
async function installToAgentDir(s) {
  const content = s.content || `# ${s.name}\n\n${s.description || ''}\n`;
  const folderName = s.name.replace(/[^\w\-]+/g, '-').replace(/^-+|-+$/g, '') || 'skill';
  if (window.showDirectoryPicker) {
    try {
      const root = await window.showDirectoryPicker();
      const dir = await root.getDirectoryHandle(folderName, { create: true });
      const fh = await dir.getFileHandle('SKILL.md', { create: true });
      const w = await fh.createWritable(); await w.write(content); await w.close();
      markUsed(s); showToast(`已装到 ${folderName}/SKILL.md`); render(); return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  download(new Blob([content], { type: 'text/markdown' }), 'SKILL.md');
  markUsed(s); showToast('已下载 SKILL.md，放进 agent 的 skills 文件夹即可'); render();
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 500);
}
async function checkUpdates(silent = false) {
  const targets = alive().filter(s => parseGitHubUrl(s.source_url || ''));
  let found = 0;
  for (const s of targets) {
    const gh = parseGitHubUrl(s.source_url);
    try {
      const res = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) continue;
      const pushed = (await res.json()).pushed_at;
      s.update_available = !!(pushed && s.source_updated_at && pushed > s.source_updated_at);
      if (!s.source_updated_at) s.source_updated_at = pushed;
      if (s.update_available) found++;
    } catch { /* 离线跳过 */ }
  }
  save(); render();
  if (!silent || found) showToast(found ? `${found} 件有新版` : '都已是最新');
}
function reRecognizeAll() {
  let n = 0;
  for (const s of alive()) {
    const info = extractScene(s);
    if (!s.scene) { s.scene = info.scene; n++; }
    s.scene_keywords = [...new Set([...(s.scene_keywords || []), ...info.scene_keywords])];
  }
  save(); render(); showToast(`已自动识别分类与场景（补全 ${n} 件）`);
}
function askClaude(s) {
  copyText(`帮我看看这个 skill 怎么用、值不值得装：\n名字：${s.name}\n类型：${s.type} · ${s.category}/${s.subcategory}\n场景：${s.scene || ''}\n说明：${s.description || '无'}\n来源：${s.source_url || '无'}\n安装命令：${s.install_cmd || '无'}`);
  showToast('问题已复制，正在打开 Muse，粘贴发送即可');
  window.open('https://muse.ai', '_blank');
}
function trashSkill(s) {
  const prev = { ...s }; s.deleted_at = new Date().toISOString(); logHistory(s, '进回收站');
  save(); detailId = null; render();
  deleteWithUndo({ message: `「${s.name}」已进回收站`,
    onUndo: () => { Object.assign(s, prev); save(); render(); }, onCommit: () => {} });
}
function toggleFav(s) { s.favorite = !s.favorite; s.updated_at = new Date().toISOString(); save(); render(); }

// ---------- 视图骨架：四入口 + 同步卡 + 深浅色 ----------
const TITLES = { warehouse: '仓库', add: '入库', graph: '图谱', ideas: '灵感' };
function header() {
  const upd = alive().filter(s => s.update_available).length;
  return `<header><div class="title">${TITLES[view]}</div>
    <button class="icon-btn theme-btn" data-theme-toggle aria-label="切换深色/浅色">${theme === 'dark' ? '☀' : '☾'}</button>
    <div class="sync" data-sync title="同步 / 备份">${esc(syncText)}${upd ? ` · ${upd} 件有新版` : ''}</div></header>`;
}
function nav() {
  const item = (v, label) => `<button class="navitem ${view === v ? 'on' : ''}" data-view="${v}">${label}</button>`;
  return `<nav>${item('warehouse', '仓库')}${item('add', '入库')}${item('graph', '图谱')}${item('ideas', '灵感')}
    <div class="nav-foot">
      <button class="sync-card" data-sync><span class="sync-dot"></span>${esc(syncText)}</button>
      <button class="theme-row" data-theme-toggle>${theme === 'dark' ? '☀ 浅色' : '☾ 深色'}</button>
    </div></nav>`;
}
const backBar = t => `<div class="backbar"><button class="ghost" id="backBtn">‹ 返回</button><span>${esc(t)}</span></div>`;

function skillCard(s, hit = '') {
  const kids = childrenOf(s.id).length || s.child_count || 0;
  const meta = [`${s.type} · ${s.category}/${s.subcategory}`];
  if (s.is_collection) meta.push(`合集${kids ? '·' + kids + (kids >= 3800 ? '+' : '') : ''}`);
  if (s.use_count) meta.push(`用过 ${s.use_count} 次`);
  if (s.update_available) meta.push('有新版');
  return `<div class="card-wrap"><button class="card" data-detail="${s.id}">
    <div class="card-name">${highlightHTML(s.name, query)}</div>
    <div class="card-desc">${highlightHTML(s.scene || s.description || s.type, query)}</div>
    <div class="card-meta">${esc(meta.join(' · '))}${hit ? ` · 命中「${esc(hit)}」` : ''}</div></button>
    <button class="star ${s.favorite ? 'on' : ''}" data-fav="${s.id}" aria-label="收藏">${s.favorite ? '★' : '☆'}</button></div>`;
}
const cardList = items => items.length
  ? items.map(x => skillCard(x.s || x, x.hit || '')).join('')
  : `<p class="empty">这里还没有 Skill。</p>`;

function warehouseView() {
  const list = topLevel();
  let body = '';
  if (path.length === 0) {
    const cats = visibleCategories(taxonomyWithCustom(), list, customCategories);
    const favs = alive().filter(s => s.favorite);
    const recent = [...alive()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 6);
    body = `<div class="search"><input id="q" placeholder="搜 Skill / 场景，如 做视频、保留格式（Ctrl+K）" value="${esc(query)}" /></div>
      <div id="searchResult">${query ? cardList(sceneSearch(alive(), query)) : ''}</div>
      <button class="row" id="recentToggle"><span>最近收藏 / 最近入库</span>
        <span class="count">${favs.length + recent.length}</span><span class="chev ${recentOpen ? 'open' : ''}">›</span></button>
      ${recentOpen ? `<div class="recent-box">
        <p class="section-label">最近收藏 <button class="ghost small" data-path="__fav__">全部收藏</button></p>
        ${favs.length ? cardList(favs.slice(0, 4)) : '<p class="empty small">还没收藏，点卡片右上角星标。</p>'}
        <p class="section-label">最近入库</p>${cardList(recent)}</div>` : ''}
      <button class="row big" data-path="__all__"><span>全部 Skill</span><span class="count">${list.length}</span></button>
      ${cats.map(c => {
        const inCat = list.filter(s => s.category === c.category);
        return `<button class="row cat-row" data-cat="${esc(c.category)}"><span class="cat-main">${esc(c.category)}
          <small>${inCat.slice(0, 3).map(s => esc(s.name)).join(' · ')}</small></span>
          <span class="count">${c.count}</span></button>`;
      }).join('')}
      ${!list.length ? '<p class="empty">仓库还是空的，去「入库」放第一件吧。</p>' : ''}`;
  } else if (path[0] === '__all__') {
    body = backBar('全部 Skill') +
      `<div class="search"><input id="q" placeholder="搜名称 / 场景 / 标签" value="${esc(query)}" /></div>
       <div id="searchResult">${cardList(query ? sceneSearch(list, query) : [...list].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name)))}</div>`;
  } else if (path[0] === '__fav__') {
    body = backBar('收藏库存') + cardList(alive().filter(s => s.favorite));
  } else if (path[0] === '__trash__') {
    body = backBar('回收站') + (trashed().length ? trashed().map(s => `
      <div class="card"><div class="card-name">${esc(s.name)}</div>
      <div class="card-meta">${esc(s.category)}/${esc(s.subcategory)} · 删除于 ${esc((s.deleted_at || '').slice(0, 10))}</div>
      <button class="ghost" data-restore="${s.id}">恢复</button>
      <button class="danger" data-purge="${s.id}">彻底删除</button></div>`).join('')
      : '<p class="empty">回收站是空的。</p>');
  } else if (path[0] === '__collection__') {
    const parent = skills.find(s => s.id === path[1]);
    const kids = childrenOf(path[1]);
    const tags = [...new Set(kids.flatMap(s => s.tags || []))].slice(0, 12);
    let shown = collectionQuery ? sceneSearch(kids, collectionQuery) : kids.map(s => ({ s }));
    if (collectionTag) shown = shown.filter(x => (x.s.tags || []).includes(collectionTag));
    body = backBar(parent ? parent.name : '合集') +
      `<p class="card-meta">合集 · ${kids.length || parent?.child_count || 0} 个子技能，子技能可单独星标收藏</p>
       <div class="search"><input id="cq" placeholder="在合集里搜场景 / 名称" value="${esc(collectionQuery)}" /></div>
       <div class="chips">${tags.map(t => `<button class="chip ${collectionTag === t ? 'on' : ''}" data-ctag="${esc(t)}">${esc(t)}</button>`).join('')}</div>
       <div id="collectionResult">${kids.length ? cardList(shown) : '<p class="empty">这个合集还没导入子技能，入库时选整个文件夹即可自动拆子技能。</p>'}</div>`;
  } else if (path.length === 1) {
    const subs = [...new Set(list.filter(s => s.category === path[0]).map(s => s.subcategory))];
    body = backBar(path[0]) +
      `<button class="row big" data-sub="*"><span>全部${esc(path[0])}</span><span class="count">${list.filter(s => s.category === path[0]).length}</span></button>` +
      subs.map(su => `<button class="row" data-sub="${esc(su)}"><span>${esc(su)}</span><span class="count">${list.filter(s => s.category === path[0] && s.subcategory === su).length}</span></button>`).join('');
  } else {
    const l = list.filter(s => s.category === path[0] && (path[1] === '*' || s.subcategory === path[1]));
    body = backBar(path[1] === '*' ? path[0] : path[1]) + cardList(l);
  }
  return `<main>${body}</main>`;
}

function addView() {
  return `<main>
    <div id="drop" class="drop">拖拽入库小组件<br><small>拖 SKILL.md / 整个文件夹 / 链接到这里，自动识别分类与场景</small></div>
    <label class="ghost btn">选文件 / 文件夹<input type="file" id="fileInput" multiple webkitdirectory hidden /></label>
    <p class="section-label">其他入库方式</p>
    <button class="row" data-panel="paste"><span>粘贴入库</span></button>
    ${addPanel === 'paste' ? `<section class="panel"><textarea id="paste" rows="4" placeholder="粘贴 GitHub 链接、分享文本或 SKILL.md 全文"></textarea>
      <button class="primary" id="pasteBtn">识别并入库</button></section>` : ''}
    <button class="row" data-panel="manual"><span>手动填写入库</span></button>
    ${addPanel === 'manual' ? `<section class="panel">
      <input id="mName" placeholder="名字" /><input id="mDesc" placeholder="一句话说明 / 适用场景" />
      <input id="mScene" placeholder="场景关键词，逗号分隔（可空，自动提取）" />
      <input id="mUrl" placeholder="来源链接（可选）" />
      <button class="primary" id="manualBtn">识别并入库</button></section>` : ''}
    <p class="section-label">库存管理</p>
    <button class="row" id="updateStockBtn"><span>更新库存</span><small class="row-sub">查 GitHub 新版 + 自动识别分类与场景</small></button>
    <button class="row" data-goto-fav><span>收藏库存</span><span class="count">${alive().filter(s => s.favorite).length}</span></button>
    <button class="row" data-goto-trash><span>回收站</span><span class="count">${trashed().length}</span></button>
  </main>`;
}

function graphView() {
  return `<main class="graphmain">
    <div class="search" style="position:relative;z-index:2"><input id="gq" placeholder="搜节点，高亮定位" /></div>
    <div id="graphSeg"></div><canvas id="graph"></canvas>
    <p class="hint">单击节点看预览卡，拖动平移，滚轮/双指缩放。合集只显示一个节点。</p></main>`;
}

// ---------- 灵感 ----------
const IDEA_STATUSES = ['萌芽中', '梳理中', '开发中', '已入库'];
function newIdea(title) {
  const rootId = newId();
  const branch = label => ({ id: newId(), label, children: [] });
  const idea = { id: newId(), title, description: '', status: '萌芽中', related: [],
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    tree: { id: rootId, label: title, children: ['使用场景与痛点', '输入与输出', '实现步骤拆解', '参考与依赖'].map(branch) } };
  ideas.unshift(idea); saveIdeasAll(); return idea;
}
function ideasView() {
  const idea = ideas.find(i => i.id === ideaId);
  if (!idea) {
    const shown = ideas.filter(i => !ideaStatusFilter || i.status === ideaStatusFilter);
    return `<main>
      <div class="idea-new"><input id="ideaTitle" placeholder="一句话记一个想开发的 Skill 灵感" />
      <button class="primary" id="ideaAdd">新建</button></div>
      <div class="chips"><button class="chip ${!ideaStatusFilter ? 'on' : ''}" data-istatus="">全部</button>
      ${IDEA_STATUSES.map(s => `<button class="chip ${ideaStatusFilter === s ? 'on' : ''}" data-istatus="${s}">${s}</button>`).join('')}</div>
      ${shown.length ? shown.map(i => `<button class="card" data-idea="${i.id}">
        <div class="card-name">${esc(i.title)}</div>
        <div class="card-desc">${esc(i.description || '点开用树状图理思路')}</div>
        <div class="card-meta">${esc(i.status)} · 更新 ${esc((i.updated_at || '').slice(0, 10))}${i.related?.length ? ` · 关联 ${i.related.length} 件` : ''}</div>
      </button>`).join('') : '<p class="empty">还没有灵感，上面一句话新建。</p>'}
    </main>`;
  }
  return `<main class="idea-main">${backBar(idea.title)}
    <input id="ideaDesc" placeholder="一句话描述" value="${esc(idea.description)}" />
    <div class="chips">${IDEA_STATUSES.map(s => `<button class="chip ${idea.status === s ? 'on' : ''}" data-setstatus="${s}">${s}</button>`).join('')}</div>
    <p class="section-label">关联参考 Skill（多选）</p>
    <div class="chips">${topLevel().map(s => `<button class="chip ${(idea.related || []).includes(s.id) ? 'on' : ''}" data-related="${s.id}">${esc(s.name)}</button>`).join('')}</div>
    <div class="tree-tools"><button class="ghost small" id="treeCenter">一键居中</button>
      <span class="card-meta">拖拽平移 · 滚轮缩放 · 双击改字 · + 加子节点 · Tab 子节点 / Enter 同级</span></div>
    <div id="treeWrap" class="tree-wrap"><div id="treeCanvas" class="tree-canvas"></div></div>
    <button class="primary" id="ideaToSkill">转为正式 Skill</button>
    <button class="danger" id="ideaDelete">删除灵感</button>
  </main>`;
}
function layoutTree(root) {
  const nodes = [], links = []; let leaf = 0;
  const walk = (node, depth, parent) => {
    const kids = node.collapsed ? [] : (node.children || []);
    let y;
    if (!kids.length) y = leaf++ * 64;
    else { const ys = kids.map(k => walk(k, depth + 1, node)); y = (ys[0] + ys[ys.length - 1]) / 2; }
    const item = { node, x: depth * 230, y, depth };
    nodes.push(item);
    if (parent) links.push({ from: parent, to: item });
    return y;
  };
  walk(root, 0, null);
  // links 的 from 是 node 对象，换成坐标
  const byNode = new Map(nodes.map(n => [n.node, n]));
  return { nodes, links: links.map(l => ({ a: byNode.get(l.from), b: l.to })) };
}
function renderTree() {
  const idea = ideas.find(i => i.id === ideaId);
  const wrap = document.getElementById('treeWrap'), canvas = document.getElementById('treeCanvas');
  if (!idea || !wrap || !canvas) return;
  const { nodes, links } = layoutTree(idea.tree);
  const w = Math.max(...nodes.map(n => n.x)) + 260, h = Math.max(...nodes.map(n => n.y)) + 90;
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  canvas.style.transform = `translate(${treeView.x}px,${treeView.y}px) scale(${treeView.k})`;
  canvas.innerHTML = `<svg class="tree-svg" width="${w}" height="${h}">` + links.map(({ a, b }) =>
    `<path d="M${a.x + 180},${a.y + 24} C${a.x + 210},${a.y + 24} ${b.x - 30},${b.y + 24} ${b.x},${b.y + 24}" />`).join('') + '</svg>' +
    nodes.map(({ node, x, y }) => `<div class="tree-node" tabindex="0" data-node="${node.id}" style="left:${x}px;top:${y}px">
      <span class="tree-label">${esc(node.label)}</span>
      ${node.children?.length ? `<button class="tree-mini" data-collapse="${node.id}">${node.collapsed ? '›' : '⌄'}</button>` : ''}
      <button class="tree-mini" data-addchild="${node.id}">+</button>
      ${node !== idea.tree ? `<button class="tree-mini" data-delnode="${node.id}">×</button>` : ''}
    </div>`).join('');
  const findNode = (node, id, parent = null) => node.id === id ? { node, parent }
    : (node.children || []).map(c => findNode(c, id, node)).find(Boolean) || null;
  const touch = () => { idea.updated_at = new Date().toISOString(); saveIdeasAll(); renderTree(); };
  canvas.querySelectorAll('[data-addchild]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const f = findNode(idea.tree, b.dataset.addchild);
    f.node.children = f.node.children || []; f.node.collapsed = false;
    f.node.children.push({ id: newId(), label: '新节点', children: [] }); touch();
  });
  canvas.querySelectorAll('[data-collapse]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const f = findNode(idea.tree, b.dataset.collapse);
    f.node.collapsed = !f.node.collapsed; touch();
  });
  canvas.querySelectorAll('[data-delnode]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const f = findNode(idea.tree, b.dataset.delnode);
    const backup = JSON.stringify(idea.tree);
    f.parent.children = f.parent.children.filter(c => c.id !== b.dataset.delnode); touch();
    deleteWithUndo({ message: '节点已删除', onUndo: () => { idea.tree = JSON.parse(backup); touch(); }, onCommit: () => {} });
  });
  canvas.querySelectorAll('.tree-node').forEach(el => {
    el.ondblclick = () => {
      const f = findNode(idea.tree, el.dataset.node);
      const v = prompt('节点文字', f.node.label);
      if (v != null && v.trim()) { f.node.label = v.trim(); if (f.node === idea.tree) idea.title = v.trim(); touch(); }
    };
    el.onkeydown = e => {
      const f = findNode(idea.tree, el.dataset.node);
      if (e.key === 'Tab') { e.preventDefault(); f.node.children = f.node.children || [];
        f.node.children.push({ id: newId(), label: '新节点', children: [] }); touch(); }
      if (e.key === 'Enter' && f.parent) { e.preventDefault();
        f.parent.children.push({ id: newId(), label: '新节点', children: [] }); touch(); }
    };
  });
  // 平移 / 缩放
  let drag = null;
  wrap.onpointerdown = e => { if (e.target === wrap || e.target === canvas || e.target.tagName === 'svg')
    drag = { x: e.clientX - treeView.x, y: e.clientY - treeView.y }; };
  wrap.onpointermove = e => { if (drag) { treeView.x = e.clientX - drag.x; treeView.y = e.clientY - drag.y;
    canvas.style.transform = `translate(${treeView.x}px,${treeView.y}px) scale(${treeView.k})`; } };
  wrap.onpointerup = () => drag = null;
  wrap.onwheel = e => { e.preventDefault();
    treeView.k = Math.min(1.8, Math.max(.35, treeView.k * (e.deltaY < 0 ? 1.1 : .9)));
    canvas.style.transform = `translate(${treeView.x}px,${treeView.y}px) scale(${treeView.k})`; };
}

// ---------- 详情结构化 ----------
function parseTriggers(s) {
  if (s.triggers?.length) return s.triggers;
  const m = (s.content || '').match(/trigger[s]?[:：]\s*([^\n]+)/i) ||
    (s.description || '').match(/当用户[^。；]+|use when[^.]+/i);
  return m ? [m[1] || m[0]] : [];
}
function detailView(s) {
  const kids = childrenOf(s.id);
  const triggers = parseTriggers(s);
  const files = s.files?.length ? s.files : (s.content ? ['SKILL.md'] : []);
  return `<div class="sheet-wrap" id="detailWrap"><div class="sheet" id="detailSheet">
    <button class="ghost" id="closeDetail">‹ 返回</button>
    <h2>${esc(s.name)} <button class="star inline ${s.favorite ? 'on' : ''}" data-fav="${s.id}">${s.favorite ? '★' : '☆'}</button></h2>
    <p class="card-meta">${esc(s.type)} · ${esc(s.category)}/${esc(s.subcategory)}${s.tags?.length ? ' · ' + s.tags.map(esc).join(' ') : ''}</p>
    ${s.scene ? `<div class="detail-block"><h3>适用场景</h3><p>${esc(s.scene)}</p>
      <p class="card-meta">${(s.scene_keywords || []).map(esc).join(' · ')}</p></div>` : ''}
    <div class="detail-block"><h3>简介</h3><p>${esc(s.description || '暂无')}</p></div>
    ${triggers.length ? `<div class="detail-block"><h3>触发词</h3><p>${triggers.map(esc).join('<br>')}</p></div>` : ''}
    ${files.length ? `<div class="detail-block"><h3>文件列表</h3><p>${files.map(esc).join('<br>')}</p></div>` : ''}
    <p class="card-meta">${s.use_count ? `用过 ${s.use_count} 次 · 最近 ${esc((s.last_used_at || '').slice(0, 10))}` : '还没用过'}${s.update_available ? ' · 来源有新版' : ''}</p>
    ${s.source_url ? `<p><a href="${esc(s.source_url)}" target="_blank">${esc(s.source_url)}</a></p>` : ''}
    ${s.install_cmd ? `<pre>${esc(s.install_cmd)}</pre>` : ''}
    <div class="detail-actions">
      ${s.is_collection ? `<button class="primary" id="openCollection">打开合集（${kids.length || s.child_count || 0} 个子技能）</button>` : ''}
      ${s.install_cmd ? '<button class="primary" id="copyInstall">复制安装命令</button>' : ''}
      <button class="ghost" id="copyContent">一键复制 SKILL.md 原文</button>
      <button class="ghost" id="downloadPack">打包下载</button>
      <button class="ghost" id="installDir">一键装到 agent 目录</button>
      <button class="ghost" id="changeCat">改分类</button>
      <button class="ghost" id="editScene">编辑场景</button>
      <button class="ghost" id="askClaude">问 Muse</button>
    </div>
    <p class="empty small">「问 Muse」复制问题并打开 Muse（跳转，非内嵌）。</p>
    ${s.content ? `<pre class="content">${esc(s.content.slice(0, 8000))}</pre>` : ''}
    ${s.history?.length ? `<div class="detail-block"><h3>更新记录</h3><p>${s.history.slice().reverse()
      .map(h => `${esc((h.at || '').slice(0, 10))} ${esc(h.text)}`).join('<br>')}</p></div>` : ''}
    <button class="danger" id="delBtn">删除（进回收站）</button>
  </div></div>`;
}

// ---------- Ctrl+K 全局搜索 ----------
function paletteView() {
  const results = paletteQuery ? sceneSearch(alive(), paletteQuery).slice(0, 12) : [];
  return `<div class="sheet-wrap palette-wrap" id="paletteWrap"><div class="sheet palette">
    <input id="paletteInput" placeholder="搜名称 / 简介 / 场景 / 标签，如 做视频" value="${esc(paletteQuery)}" />
    <div id="paletteResults">${paletteQuery ? cardList(results) : '<p class="empty small">输入关键词，场景词也能搜。</p>'}</div>
  </div></div>`;
}

function render() {
  if (graph) { graph.destroy(); graph = null; }
  app.innerHTML = header() +
    (view === 'warehouse' ? warehouseView() : view === 'add' ? addView()
      : view === 'graph' ? graphView() : ideasView()) +
    nav() + (detail() ? detailView(detail()) : '') +
    (showSync ? syncView() : '') + (showPalette ? paletteView() : '');
  bind();
  const main = app.querySelector('main');
  if (main) { animatePageIn(main, { direction: 'fade' }); staggerIn(main, '.row, .card'); }
  if (view === 'graph') setupGraph();
  if (view === 'ideas' && ideaId) renderTree();
  if (showPalette) document.getElementById('paletteInput')?.focus();
}

function setupGraph() {
  const canvas = document.getElementById('graph'); if (!canvas) return;
  graph = createGraph(canvas, {
    ...buildGraphData(alive(), { mode: graphMode }),
    onNodeOpen: node => {
      if (node.kind === 'skill') { detailId = node.id; render(); }
      else if (graphMode === 'category') { view = 'warehouse'; path = [node.label]; render(); }
    },
  });
  const seg = createSegmentedControl({
    options: [{ value: 'category', label: '按分类' }, { value: 'tag', label: '按标签' }],
    value: graphMode, onChange: v => { graphMode = v; render(); },
  });
  document.getElementById('graphSeg')?.appendChild(seg.el);
  const gq = document.getElementById('gq');
  if (gq) bindGraphSearch(gq, graph);
}

function openCategoryManager() {
  const cats = visibleCategories(taxonomyWithCustom(), topLevel(), customCategories);
  showCategoryManager({
    categories: cats.map(c => ({ name: c.category, count: c.count, builtin: c.category in TAXONOMY })),
    onAdd: name => { if (!customCategories.includes(name)) { customCategories.push(name); localStorage.setItem('skillvault.customCats', JSON.stringify(customCategories)); } render(); },
    onRename: (oldName, newName) => {
      skills.forEach(s => { if (s.category === oldName) s.category = newName; });
      customCategories = customCategories.map(c => c === oldName ? newName : c);
      localStorage.setItem('skillvault.customCats', JSON.stringify(customCategories)); save(); render();
    },
    onDelete: name => {
      skills.forEach(s => { if (s.category === name) { s.category = '工具'; s.subcategory = '效率工具'; } });
      customCategories = customCategories.filter(c => c !== name);
      localStorage.setItem('skillvault.customCats', JSON.stringify(customCategories)); save(); render();
    },
  });
}
function changeCategory(s) {
  showCategoryPicker({ taxonomy: taxonomyWithCustom(), title: `「${s.name}」改到哪个分类`,
    onPick: ({ category, subcategory }) => {
      s.category = category; s.subcategory = subcategory;
      s.updated_at = new Date().toISOString(); logHistory(s, '改分类'); save(); render(); showToast('已改分类');
    } });
}

function bind() {
  const $ = id => document.getElementById(id);
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
    view = b.dataset.view; if (view === 'warehouse') path = []; if (view === 'ideas') ideaId = null; render();
  });
  document.querySelectorAll('[data-theme-toggle]').forEach(b => b.onclick = () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('skillvault.theme', theme); render();
  });
  document.querySelectorAll('[data-sync]').forEach(b => b.onclick = () => { showSync = true; render(); });
  document.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { path = [b.dataset.cat]; render(); });
  document.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => { path = [path[0], b.dataset.sub]; render(); });
  document.querySelectorAll('[data-path]').forEach(b => b.onclick = () => { path = [b.dataset.path]; render(); });
  document.querySelectorAll('[data-detail]').forEach(b => b.onclick = () => { detailId = b.dataset.detail; showPalette = false; render(); });
  document.querySelectorAll('[data-fav]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const s = skills.find(x => x.id === b.dataset.fav); if (s) toggleFav(s);
  });
  document.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => {
    const s = skills.find(x => x.id === b.dataset.restore); s.deleted_at = null; save(); render(); showToast('已恢复');
  });
  document.querySelectorAll('[data-purge]').forEach(b => b.onclick = () => {
    skills = skills.filter(x => x.id !== b.dataset.purge); save(); render(); showToast('已彻底删除');
  });
  if ($('backBtn')) $('backBtn').onclick = () => {
    if (view === 'ideas' && ideaId) ideaId = null; else path.pop(); render();
  };
  if ($('recentToggle')) $('recentToggle').onclick = () => { recentOpen = !recentOpen; render(); };
  if ($('q')) bindSearch($('q'), {
    onQuery: q => { query = q; const box = $('searchResult');
      if (box) { box.innerHTML = q ? cardList(sceneSearch(alive(), q))
        : (path[0] === '__all__' ? cardList(topLevel()) : ''); bindCardClicks(box); } },
    onSubmit: q => { const first = sceneSearch(alive(), q)[0]; if (first) { detailId = first.s.id; render(); } },
  });
  if ($('cq')) bindSearch($('cq'), { onQuery: q => { collectionQuery = q; render();
    const el = $('cq'); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); } });
  document.querySelectorAll('[data-ctag]').forEach(b => b.onclick = () => {
    collectionTag = collectionTag === b.dataset.ctag ? '' : b.dataset.ctag; render();
  });
  bindItemMenu(app, { selector: '[data-detail]',
    getItems: el => skillContextItems(skills.find(s => s.id === el.dataset.detail)),
    onAction: (id, el) => { const s = skills.find(x => x.id === el.dataset.detail); if (!s) return;
      if (id === 'copy-install') copyAndMark(s, s.install_cmd, '安装命令');
      else if (id === 'copy-name') copyText(s.name).then(() => showToast('已复制名字'));
      else if (id === 'change-category') changeCategory(s);
      else if (id === 'delete') trashSkill(s); } });
  bindItemMenu(app, { selector: '[data-cat]',
    getItems: () => [{ id: 'manage', label: '管理分类（改名/删除/新增）' }],
    onAction: () => openCategoryManager() });
  // 入库
  document.querySelectorAll('[data-panel]').forEach(b => b.onclick = () => {
    addPanel = addPanel === b.dataset.panel ? '' : b.dataset.panel; render();
  });
  if ($('drop')) bindDropZone($('drop'), { onFiles: ingestFiles, onText: ingestText });
  if ($('fileInput')) $('fileInput').onchange = e => ingestFiles(e.target.files);
  if ($('pasteBtn')) $('pasteBtn').onclick = () => ingestText($('paste').value);
  if ($('manualBtn')) $('manualBtn').onclick = () => {
    if (!$('mName').value.trim()) { showToast('先填名字'); return; }
    const r = recognize({ name: $('mName').value.trim(), text: $('mDesc').value.trim(), url: $('mUrl').value.trim() });
    const kw = $('mScene').value.split(/[,，]/).map(x => x.trim()).filter(Boolean);
    reviewIngest([makeSkill({ name: r.name, type: r.type, category: r.category, subcategory: r.subcategory,
      description: $('mDesc').value.trim() || r.description, tags: r.tags,
      scene: $('mDesc').value.trim() || r.scene,
      scene_keywords: kw.length ? kw : r.scene_keywords, source_url: $('mUrl').value.trim() })], '手动填写');
  };
  if ($('updateStockBtn')) $('updateStockBtn').onclick = async () => { reRecognizeAll(); await checkUpdates(false); };
  document.querySelectorAll('[data-goto-fav]').forEach(b => b.onclick = () => { view = 'warehouse'; path = ['__fav__']; render(); });
  document.querySelectorAll('[data-goto-trash]').forEach(b => b.onclick = () => { view = 'warehouse'; path = ['__trash__']; render(); });
  // 灵感
  if ($('ideaAdd')) $('ideaAdd').onclick = () => {
    const t = $('ideaTitle').value.trim(); if (!t) { showToast('先写一句话'); return; }
    ideaId = newIdea(t).id; render();
  };
  document.querySelectorAll('[data-istatus]').forEach(b => b.onclick = () => { ideaStatusFilter = b.dataset.istatus; render(); });
  document.querySelectorAll('[data-idea]').forEach(b => b.onclick = () => { ideaId = b.dataset.idea; treeView = { x: 20, y: 20, k: 1 }; render(); });
  const idea = ideas.find(i => i.id === ideaId);
  if (idea) {
    if ($('ideaDesc')) $('ideaDesc').onchange = e => { idea.description = e.target.value;
      idea.updated_at = new Date().toISOString(); saveIdeasAll(); };
    document.querySelectorAll('[data-setstatus]').forEach(b => b.onclick = () => {
      idea.status = b.dataset.setstatus; idea.updated_at = new Date().toISOString(); saveIdeasAll(); render(); });
    document.querySelectorAll('[data-related]').forEach(b => b.onclick = () => {
      idea.related = idea.related || [];
      idea.related = idea.related.includes(b.dataset.related)
        ? idea.related.filter(x => x !== b.dataset.related) : [...idea.related, b.dataset.related];
      idea.updated_at = new Date().toISOString(); saveIdeasAll(); render(); });
    if ($('treeCenter')) $('treeCenter').onclick = () => { treeView = { x: 20, y: 20, k: 1 }; renderTree(); };
    if ($('ideaDelete')) $('ideaDelete').onclick = () => {
      const backup = idea; ideas = ideas.filter(i => i.id !== idea.id); ideaId = null; saveIdeasAll(); render();
      deleteWithUndo({ message: '灵感已删除', onUndo: () => { ideas.unshift(backup); saveIdeasAll(); render(); }, onCommit: () => {} });
    };
    if ($('ideaToSkill')) $('ideaToSkill').onclick = () => {
      const treeText = JSON.stringify(idea.tree, null, 2);
      const content = `# ${idea.title}\n\n${idea.description || ''}\n\n## 思路树\n\n\`\`\`json\n${treeText}\n\`\`\`\n`;
      const r = recognize({ name: idea.title, text: idea.description });
      showIngestReview({ items: findDuplicates([makeSkill({ name: idea.title, description: idea.description || r.description,
        category: r.category, subcategory: r.subcategory, scene: idea.description, content })], alive()),
        taxonomy: taxonomyWithCustom(), sourceLabel: '灵感转为正式 Skill',
        onConfirm: confirmed => { commitIngest(confirmed); idea.status = '已入库';
          idea.updated_at = new Date().toISOString(); saveIdeasAll(); },
        onCancel: () => showToast('已取消，未标记已入库') });
    };
  }
  // 详情
  const s = detail();
  if (s && $('detailWrap')) {
    bindSheet($('detailWrap'), $('detailSheet'), { onClose: () => { detailId = null; render(); } });
    if ($('closeDetail')) $('closeDetail').onclick = () => { detailId = null; render(); };
    if ($('openCollection')) $('openCollection').onclick = () => {
      detailId = null; view = 'warehouse'; path = ['__collection__', s.id];
      collectionQuery = ''; collectionTag = ''; render(); };
    if ($('copyInstall')) $('copyInstall').onclick = () => copyAndMark(s, s.install_cmd, '安装命令');
    if ($('copyContent')) $('copyContent').onclick = () =>
      copyAndMark(s, s.content || `# ${s.name}\n\n${s.description || ''}\n`, 'SKILL.md 原文');
    if ($('downloadPack')) $('downloadPack').onclick = () => {
      download(new Blob([JSON.stringify({ skill: s, children: childrenOf(s.id) }, null, 2)],
        { type: 'application/json' }), `${s.name.replace(/[^\w\-]+/g, '-')}-pack.json`);
      showToast('已打包下载（含子技能）'); };
    if ($('installDir')) $('installDir').onclick = () => installToAgentDir(s);
    if ($('changeCat')) $('changeCat').onclick = () => changeCategory(s);
    if ($('editScene')) $('editScene').onclick = () => {
      const scene = prompt('适用场景（一句话）', s.scene || '');
      if (scene == null) return;
      const kw = prompt('场景关键词，逗号分隔', (s.scene_keywords || []).join(','));
      s.scene = scene.trim();
      if (kw != null) s.scene_keywords = kw.split(/[,，]/).map(x => x.trim()).filter(Boolean);
      logHistory(s, '编辑场景'); save(); render(); };
    if ($('askClaude')) $('askClaude').onclick = () => askClaude(s);
    if ($('delBtn')) $('delBtn').onclick = () => trashSkill(s);
  }
  // 同步弹窗
  if (showSync && $('syncWrap')) {
    bindSheet($('syncWrap'), $('syncSheet'), { onClose: () => { showSync = false; render(); } });
    if ($('closeSync')) $('closeSync').onclick = () => { showSync = false; render(); };
    if ($('gistSyncBtn')) $('gistSyncBtn').onclick = async () => {
      gistConfig.token = $('gistToken').value.trim();
      if (!gistConfig.token) { showToast('先填 Token'); return; }
      showSync = false; await doSync(); };
    if ($('gistClearBtn')) $('gistClearBtn').onclick = () => {
      gistConfig.clear(); syncText = '本地模式 · 点我同步'; render(); showToast('已清除本机 Token'); };
    if ($('exportBtn')) $('exportBtn').onclick = () => {
      download(new Blob([exportJSON(skills, ideas)], { type: 'application/json' }), exportFilename());
      showToast('已导出备份（含灵感）'); };
    if ($('importInput')) $('importInput').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const r = importJSON(await f.text(), { mode: 'merge' });
        skills = r.skills; ideas = loadIdeas(); showSync = false; render(); showIngestResult(r);
      } catch (err) { showToast(err.message); } };
  }
  // Ctrl+K 面板
  if (showPalette && $('paletteInput')) {
    $('paletteWrap').onclick = e => { if (e.target.id === 'paletteWrap') { showPalette = false; render(); } };
    bindSearch($('paletteInput'), { onQuery: q => { paletteQuery = q;
      const box = $('paletteResults');
      if (box) { box.innerHTML = q ? cardList(sceneSearch(alive(), q).slice(0, 12))
        : '<p class="empty small">输入关键词，场景词也能搜。</p>'; bindCardClicks(box); } },
      onSubmit: q => { const f = sceneSearch(alive(), q)[0];
        if (f) { detailId = f.s.id; showPalette = false; render(); } } });
  }
}
function bindCardClicks(box) {
  box?.querySelectorAll('[data-detail]').forEach(b => b.onclick = () => {
    detailId = b.dataset.detail; showPalette = false; render(); });
  box?.querySelectorAll('[data-fav]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const s = skills.find(x => x.id === b.dataset.fav); if (s) toggleFav(s); });
}

bindPasteTarget(document, {
  shouldHandle: () => !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || ''),
  onText: text => { if (detectPasteKind(text) === 'url') ingestText(text); },
  onFiles: ingestFiles,
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault(); showPalette = !showPalette; paletteQuery = ''; render(); return;
  }
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) {
    e.preventDefault(); view = 'warehouse'; path = []; render();
    document.getElementById('q')?.focus();
  }
  if (e.key === 'Escape') {
    if (showPalette) { showPalette = false; render(); }
    else if (detailId) { detailId = null; render(); }
  }
});

(async () => { render(); checkUpdates(true); if (gistConfig.token) doSync(); })();
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
