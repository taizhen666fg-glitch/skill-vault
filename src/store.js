// store.js — 数据层：本地存储 CRUD + 搜索/导入导出 + 同步适配器（本地 / Supabase 预留）。
//
// 【为什么用 localStorage 而不是 IndexedDB】
// 自己玩阶段数据就是几十~几百条文本记录（一条 skill 约 0.5~5KB，含 SKILL.md 原文），
// localStorage 的 5MB 上限够装上千条；而且它是同步 API，现有 UI（main.js）就是
// 同步读写的，换 IndexedDB 要把整个 UI 改成 async，得不偿失。
// 风险与退路：① 容量到顶时 save 会抛错并提示导出备份；② 以后真要存图片/大文件，
// 再把 LocalAdapter 内部换成 IndexedDB——上层走的是 SyncAdapter 接口，不用改 UI。
//
// 【电脑/手机同步（当前）】靠导出/导入 JSON：exportJSON() 生成文件，另一台 importJSON() 合并。
// 【以后】填 .env 的 Supabase 配置 + 邮箱登录，createSyncAdapter() 自动切 SupabaseAdapter 云同步；
// 未配置时自动本地模式。密钥只读 import.meta.env，代码里不写真实密钥。
//
// 兼容旧接口：supabase / local.load / local.save / syncWithCloud / pushSkill / deleteCloud 保留原签名。

import { createClient } from '@supabase/supabase-js';
import { makeSkill, newId } from './classify.js';
import { normalizeClassification } from './taxonomy.js';

/* ------------------------------------------------------------------ 配置 */

const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
const SUPABASE_URL = env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY || '';
const supabaseConfigured = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY
  && !SUPABASE_URL.includes('你的项目') && !SUPABASE_ANON_KEY.includes('你的'),
);

/**
 * Supabase 客户端（已配置才有值，否则 null = 本地模式）。
 * 保留静态 import 是为了兼容现有 UI 同步判断 `supabase ? 登录 : 本地模式`；
 * 代价是包体积稍大，自己玩阶段可接受。以后要瘦身可改动态 import + 异步初始化。
 */
export const supabase = supabaseConfigured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

export const STORAGE_KEY = 'skillvault.skills.v1';
export const EXPORT_APP = 'skill-vault';
export const EXPORT_VERSION = 1;

/* ------------------------------------------------------------------ 种子数据
 * 太真现有的 10 件。链接不确定的只写名称、source_url 留空，不编造 URL。
 * id 用固定 UUID：电脑和手机各装一份时是同一条记录，导入合并/云同步不会重复。
 * updated_at 用固定时间，避免种子在同步时盖掉用户后来的修改。
 */
const SEED_TIME = '2026-12-25T00:00:00.000Z';
const seed = (n, fields) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  source_url: '', install_cmd: '', content: '', tags: [],
  created_at: SEED_TIME, updated_at: SEED_TIME,
  ...fields,
});

export const SEED_SKILLS = [
  seed(1, {
    name: 'documents_revision_preservation', type: 'Agent Skill',
    category: '办公', subcategory: '文档修订',
    description: '修订已有 PPT/文档时保留原有素材（竞品图、包装、海报、logo 不擅自删改），并逐条核对每处修改。',
    tags: ['文档', 'PPT', '修订'],
  }),
  seed(2, {
    name: 'ui-ux-pro-max-skill', type: 'Agent Skill',
    category: '设计', subcategory: 'UI/UX设计',
    description: 'UI/UX 设计类 Skill（GitHub 项目，具体链接待补）。',
    tags: ['UI/UX', '设计', 'GitHub'],
  }),
  seed(3, {
    name: 'anthropics/skills', type: '合集',
    category: 'AI模型', subcategory: 'Skill合集',
    description: 'Anthropic 官方 Agent Skills 合集仓库。',
    tags: ['Claude', 'Skill', '合集'],
  }),
  seed(4, {
    name: 'google/skills', type: '合集',
    category: 'AI模型', subcategory: 'Skill合集',
    description: 'Google 的 Agent Skills 合集仓库。',
    tags: ['Gemini', 'Skill', '合集'],
  }),
  seed(5, {
    name: 'agentic-awesome-skills', type: '合集',
    category: 'AI模型', subcategory: 'Skill合集',
    description: 'Awesome 风格的 Agent Skills 大合集（GitHub 项目，具体链接待补）。',
    tags: ['Agent', 'Skill', '合集', 'GitHub'],
  }),
  seed(6, {
    name: 'GPT-SoVITS', type: '开源项目',
    category: '音频', subcategory: '声音克隆',
    description: '少样本语音合成/声音克隆开源项目（bilibili 仓库，具体链接待补）。',
    tags: ['语音合成', '声音克隆', '开源'],
  }),
  seed(7, {
    name: 'WinRust', type: '开源项目',
    category: '工具', subcategory: '系统工具',
    description: '太真收藏的项目，具体用途待补充确认。',
    tags: ['Windows', 'Rust'],
  }),
  seed(8, {
    name: 'cinetic', type: '开源项目',
    category: '工具', subcategory: '效率工具',
    description: '太真收藏的项目，具体用途待补充确认。',
    tags: [],
  }),
  seed(9, {
    name: 'reverse-api-engineer', type: 'Agent Skill',
    category: '开发编程', subcategory: 'API与接口',
    description: '逆向分析网站/应用的 API 接口，摸清请求与数据结构。',
    tags: ['API', '逆向'],
  }),
  seed(10, {
    name: 'ackness/skill-manager', type: '开源项目',
    category: 'AI模型', subcategory: 'Skill管理',
    description: 'Skill 管理工具，用来整理/管理收藏的 skills。',
    tags: ['Skill', '管理'],
  }),
];

/* ------------------------------------------------------------------ 本地存储
 * localStorage 不可用时（Node 测试、隐私模式）退回内存，接口不变。
 */
const memoryFallback = new Map();
const storage = {
  get(key) {
    try { return globalThis.localStorage?.getItem(key) ?? memoryFallback.get(key) ?? null; }
    catch { return memoryFallback.get(key) ?? null; }
  },
  set(key, value) {
    try {
      if (globalThis.localStorage) { globalThis.localStorage.setItem(key, value); return; }
      throw new Error('no localStorage');
    } catch (e) {
      if (e?.name === 'QuotaExceededError') {
        throw new Error('本地存储已满（约 5MB）。请先导出 JSON 备份，再删掉不用的 skill。');
      }
      memoryFallback.set(key, value);
    }
  },
  remove(key) {
    try { globalThis.localStorage?.removeItem(key); } catch { /* ignore */ }
    memoryFallback.delete(key);
  },
};

/** 入库字段白名单：剥掉 classify 附带的别名/置信度等临时字段，与 schema.sql 对齐。 */
const SKILL_FIELDS = ['id', 'name', 'type', 'category', 'subcategory', 'description',
  'source_url', 'install_cmd', 'content', 'tags', 'created_at', 'updated_at',
  'use_count', 'last_used_at', 'deleted_at', 'source_updated_at', 'update_available'];

export function toRecord(skill) {
  const out = {};
  for (const f of SKILL_FIELDS) if (skill?.[f] !== undefined) out[f] = skill[f];
  out.id = out.id || newId();
  out.name = out.name || '未命名 Skill';
  out.type = out.type || 'Agent Skill';
  const cls = normalizeClassification(out.category, out.subcategory);
  out.category = cls.category;
  out.subcategory = cls.subcategory;
  out.description = out.description || '';
  out.source_url = out.source_url || skill?.sourceUrl || '';
  out.install_cmd = out.install_cmd || skill?.installCommand || '';
  out.content = out.content || '';
  out.tags = Array.isArray(out.tags) ? out.tags.filter(Boolean) : [];
  const now = new Date().toISOString();
  out.created_at = out.created_at || now;
  out.updated_at = out.updated_at || now;
  return out;
}

export const local = {
  /**
   * 读取全部 skill。首次运行（从没存过）自动写入 10 件种子；
   * 用户删光后存的是空数组，不会再把种子塞回来。
   */
  load() {
    const raw = storage.get(STORAGE_KEY);
    if (raw === null || raw === undefined) {
      const seeds = SEED_SKILLS.map(toRecord);
      local.save(seeds);
      return seeds;
    }
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(toRecord) : [];
    } catch { return []; }
  },
  save(skills) {
    storage.set(STORAGE_KEY, JSON.stringify((skills || []).map(toRecord)));
  },
  clear() { storage.remove(STORAGE_KEY); },
  /** 恢复种子数据（覆盖当前全部，慎用，UI 需二次确认）。 */
  resetToSeed() {
    const seeds = SEED_SKILLS.map(toRecord);
    local.save(seeds);
    return seeds;
  },
};

/* ------------------------------------------------------------------ CRUD / 查询
 * 无状态函数版：每次从 local 读、改、写回。UI 已有自己的 skills 数组时，
 * 也可以只用 local.load/save + 下面的 querySkills/searchSkills 纯函数。
 */
export function listSkills() { return local.load(); }

export function getSkill(id) {
  return local.load().find((s) => s.id === id) || null;
}

/** 新增（partial 会经 makeSkill 自动识别补全）。同名同链接视为重复，返回已有那条。 */
export function addSkill(partial) {
  const skills = local.load();
  const skill = toRecord(makeSkill(partial));
  const dup = skills.find((s) => s.name === skill.name && s.source_url === skill.source_url);
  if (dup) return dup;
  skills.push(skill);
  local.save(skills);
  return skill;
}

/** 按 id 修改；patch 里的分类会自动修成合法组合，updated_at 自动刷新。找不到返回 null。 */
export function updateSkill(id, patch = {}) {
  const skills = local.load();
  const i = skills.findIndex((s) => s.id === id);
  if (i < 0) return null;
  skills[i] = toRecord({
    ...skills[i], ...patch, id,
    source_url: patch.source_url ?? patch.sourceUrl ?? skills[i].source_url,
    install_cmd: patch.install_cmd ?? patch.installCommand ?? skills[i].install_cmd,
    updated_at: new Date().toISOString(),
  });
  local.save(skills);
  return skills[i];
}

export function removeSkill(id) {
  const skills = local.load();
  const next = skills.filter((s) => s.id !== id);
  if (next.length === skills.length) return false;
  local.save(next);
  return true;
}

/**
 * 按条件查询（纯函数，传 skills 数组；不传则读本地）。
 * 条件：{ category, subcategory, type, tag, keyword }，全可选、组合为 AND。
 */
export function querySkills(skills, filters = {}) {
  const list = Array.isArray(skills) ? skills : local.load();
  const f = Array.isArray(skills) ? filters : skills || {};
  const kw = (f.keyword || '').trim().toLowerCase();
  return list.filter((s) => {
    if (f.category && s.category !== f.category) return false;
    if (f.subcategory && s.subcategory !== f.subcategory) return false;
    if (f.type && s.type !== f.type) return false;
    if (f.tag && !(s.tags || []).includes(f.tag)) return false;
    if (kw && !searchText(s).includes(kw)) return false;
    return true;
  });
}

function searchText(s) {
  return [s.name, s.description, s.category, s.subcategory, s.type,
    (s.tags || []).join(' '), s.source_url].join(' ').toLowerCase();
}

/** 关键词搜索（名称/描述/分类/标签/链接），空格分词、全部命中才算。 */
export function searchSkills(keyword = '', skills) {
  const list = Array.isArray(skills) ? skills : local.load();
  const words = String(keyword).trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((s) => words.every((w) => searchText(s).includes(w)));
}

/** 分类计数：{ 大类: { total, subs: { 小分类: n } } }，只含有货的分类，给首页渲染用。 */
export function countByCategory(skills) {
  const list = Array.isArray(skills) ? skills : local.load();
  const out = {};
  for (const s of list) {
    out[s.category] = out[s.category] || { total: 0, subs: {} };
    out[s.category].total++;
    out[s.category].subs[s.subcategory] = (out[s.category].subs[s.subcategory] || 0) + 1;
  }
  return out;
}

/* ------------------------------------------------------------------ 导入 / 导出
 * 电脑 <-> 手机同步就靠这个：导出 JSON 文件发到另一台，导入时按 id 合并、
 * updated_at 新的赢，所以两边各改各的也不会互相覆盖丢数据。
 */
export function exportJSON(skills) {
  const list = (Array.isArray(skills) ? skills : local.load()).map(toRecord);
  return JSON.stringify({
    app: EXPORT_APP, version: EXPORT_VERSION,
    exported_at: new Date().toISOString(), count: list.length, skills: list,
  }, null, 2);
}

/** 建议的导出文件名，如 skill-vault-2026-12-26.json。 */
export function exportFilename(date = new Date()) {
  return `skill-vault-${date.toISOString().slice(0, 10)}.json`;
}

/**
 * 导入 JSON（接受 exportJSON 的格式，也接受裸数组）。
 * mode: 'merge'（默认，按 id 合并、新者胜）| 'replace'（整库替换）。
 * 返回 { skills, added, updated, skipped }。格式不对直接抛错，不动现有数据。
 */
export function importJSON(text, { mode = 'merge' } = {}) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('导入失败：不是有效的 JSON 文件'); }
  const incoming = Array.isArray(parsed) ? parsed : parsed?.skills;
  if (!Array.isArray(incoming)) throw new Error('导入失败：文件里没有 skills 列表');
  const records = incoming
    .filter((s) => s && typeof s === 'object' && (s.name || s.id))
    .map((s) => toRecord(makeSkill(s)));

  if (mode === 'replace') {
    local.save(records);
    return { skills: records, added: records.length, updated: 0, skipped: incoming.length - records.length };
  }
  const byId = new Map(local.load().map((s) => [s.id, s]));
  let added = 0, updated = 0, skipped = incoming.length - records.length;
  for (const rec of records) {
    const existing = byId.get(rec.id);
    if (!existing) { byId.set(rec.id, rec); added++; }
    else if (new Date(rec.updated_at) > new Date(existing.updated_at)) { byId.set(rec.id, rec); updated++; }
    else skipped++;
  }
  const skills = [...byId.values()];
  local.save(skills);
  return { skills, added, updated, skipped };
}

/* ------------------------------------------------------------------ 同步适配器
 * SyncAdapter 接口（JSDoc 约定，本地与云端实现同一套）：
 *   mode: 'local' | 'supabase'
 *   load(): Promise<Skill[]>            读全部
 *   saveAll(skills): Promise<void>      整库写入
 *   upsert(skill): Promise<void>        新增/修改一条
 *   remove(id): Promise<void>           删除一条
 *   sync(localSkills): Promise<{ skills, status }>  双向合并（按 id + updated_at 新者胜）
 * 邮箱登录只在 SupabaseAdapter 上：signUp/signIn/signOut/getSession。
 * 以后启用云同步：填 .env -> 用户邮箱登录 -> createSyncAdapter() 返回云端适配器，
 * UI 层代码不用改（现在 main.js 走的旧函数内部也是委托给适配器）。
 */

export class LocalAdapter {
  constructor() { this.mode = 'local'; }
  async load() { return local.load(); }
  async saveAll(skills) { local.save(skills); }
  async upsert(skill) {
    const skills = local.load();
    const rec = toRecord(skill);
    const i = skills.findIndex((s) => s.id === rec.id);
    if (i >= 0) skills[i] = rec; else skills.push(rec);
    local.save(skills);
  }
  async remove(id) { removeSkill(id); }
  async sync(localSkills) {
    const skills = Array.isArray(localSkills) ? localSkills.map(toRecord) : local.load();
    local.save(skills);
    return { skills, status: 'local' };
  }
}

/**
 * Supabase 适配器骨架：邮箱登录 + 云同步。
 * 未配置 .env 时构造会抛错——请走 createSyncAdapter()，它会自动回退本地。
 * 数据表结构见 supabase/schema.sql（RLS 保证每人只能读写自己的）。
 */
export class SupabaseAdapter {
  constructor(client = supabase) {
    if (!client) throw new Error('Supabase 未配置：请在 .env 填 VITE_SUPABASE_URL 与 VITE_SUPABASE_ANON_KEY');
    this.mode = 'supabase';
    this.client = client;
    this.user = null;
  }

  /* 邮箱登录（以后启用；现在 UI 已在用 supabase.auth，逻辑一致） */
  async signUp(email, password) {
    const { data, error } = await this.client.auth.signUp({ email, password });
    if (error) throw error;
    this.user = data.user;
    return data;
  }
  async signIn(email, password) {
    const { data, error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.user = data.user;
    return data;
  }
  async signOut() {
    await this.client.auth.signOut();
    this.user = null;
  }
  async getSession() {
    const { data } = await this.client.auth.getSession();
    this.user = data.session?.user || null;
    return data.session;
  }
  async requireUser() {
    if (!this.user) await this.getSession();
    if (!this.user) throw new Error('未登录：云同步需要先邮箱登录');
    return this.user;
  }

  async load() {
    const user = await this.requireUser();
    const { data, error } = await this.client.from('skills').select('*').eq('user_id', user.id);
    if (error) throw error;
    return (data || []).map(toRecord);
  }
  async saveAll(skills) {
    const user = await this.requireUser();
    const rows = skills.map((s) => ({ ...toRecord(s), user_id: user.id }));
    if (!rows.length) return;
    const { error } = await this.client.from('skills').upsert(rows);
    if (error) throw error;
  }
  async upsert(skill) { await this.saveAll([skill]); }
  async remove(id) {
    const user = await this.requireUser();
    const { error } = await this.client.from('skills').delete()
      .eq('id', id).eq('user_id', user.id);
    if (error) throw error;
  }
  /** 双向合并：云端与本地按 id 对齐，updated_at 新的赢，本地较新的推上去。 */
  async sync(localSkills = []) {
    const cloud = await this.load();
    const byId = new Map(cloud.map((s) => [s.id, s]));
    const toPush = [];
    for (const raw of localSkills) {
      const s = toRecord(raw);
      const c = byId.get(s.id);
      if (!c || new Date(s.updated_at) > new Date(c.updated_at)) {
        byId.set(s.id, s);
        toPush.push(s);
      }
    }
    if (toPush.length) await this.saveAll(toPush);
    const skills = [...byId.values()];
    local.save(skills); // 云端结果回写本地，离线也能看
    return { skills, status: 'synced' };
  }
}

/**
 * 按配置选适配器：配了 Supabase 用云端骨架，没配自动本地。
 * 返回 { adapter, mode }。注意云端适配器仍需用户登录后 sync 才有数据。
 */
export function createSyncAdapter() {
  if (supabase) return { adapter: new SupabaseAdapter(supabase), mode: 'supabase' };
  return { adapter: new LocalAdapter(), mode: 'local' };
}

export const syncMode = supabase ? 'supabase' : 'local';

/* ------------------------------------------------------------------ 旧接口兼容
 * main.js 现在用的三个函数，内部委托给适配器，签名与行为不变。
 */
export async function syncWithCloud(localSkills, userId) {
  if (!supabase || !userId) return { skills: localSkills, status: 'local' };
  const adapter = new SupabaseAdapter(supabase);
  adapter.user = { id: userId };
  return adapter.sync(localSkills);
}

export async function pushSkill(skill, userId) {
  if (!supabase || !userId) return;
  const adapter = new SupabaseAdapter(supabase);
  adapter.user = { id: userId };
  await adapter.upsert(skill);
}

export async function deleteCloud(id, userId) {
  if (!supabase || !userId) return;
  const adapter = new SupabaseAdapter(supabase);
  adapter.user = { id: userId };
  await adapter.remove(id);
}
