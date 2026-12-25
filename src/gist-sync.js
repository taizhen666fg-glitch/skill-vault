// GitHub Gist 私密同步：零服务器成本，数据存在用户自己的私密 Gist 里。
// Token 只存本机 localStorage，绝不写进代码/仓库；仅需 gist 权限。
const TOKEN_KEY = 'skillvault.gist.token';
const GIST_ID_KEY = 'skillvault.gist.id';
const LAST_SYNC_KEY = 'skillvault.gist.lastSync';
export const GIST_FILENAME = 'skill-warehouse-data.json';
const API = 'https://api.github.com';

export const gistConfig = {
  get token() { return localStorage.getItem(TOKEN_KEY) || ''; },
  set token(v) { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); },
  get gistId() { return localStorage.getItem(GIST_ID_KEY) || ''; },
  set gistId(v) { v ? localStorage.setItem(GIST_ID_KEY, v) : localStorage.removeItem(GIST_ID_KEY); },
  get lastSync() { return localStorage.getItem(LAST_SYNC_KEY) || ''; },
  set lastSync(v) { localStorage.setItem(LAST_SYNC_KEY, v); },
  clear() { this.token = ''; this.gistId = ''; },
};

async function gh(path, { method = 'GET', body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${gistConfig.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new Error('Token 无效或已过期，重新填一个（仅需 gist 权限）');
  if (res.status === 403) throw new Error('GitHub 拒绝访问：确认 Token 有 gist 权限，或稍后再试（限流）');
  if (!res.ok) throw new Error(`GitHub 同步失败（HTTP ${res.status}）`);
  return res.status === 204 ? null : res.json();
}

/** 找已关联的 Gist；没有就按文件名在自己的 Gist 里找；再没有就新建私密 Gist。 */
async function ensureGist(payload) {
  if (gistConfig.gistId) {
    try { return await gh(`/gists/${gistConfig.gistId}`); }
    catch { gistConfig.gistId = ''; }
  }
  const mine = await gh('/gists?per_page=100');
  const found = mine.find(g => g.files && g.files[GIST_FILENAME]);
  if (found) { gistConfig.gistId = found.id; return gh(`/gists/${found.id}`); }
  const created = await gh('/gists', {
    method: 'POST',
    body: {
      description: 'Skill 仓库数据（SkillVault 私密同步）',
      public: false,
      files: { [GIST_FILENAME]: { content: JSON.stringify(payload, null, 2) } },
    },
  });
  gistConfig.gistId = created.id;
  return created;
}

/** 按 id 合并，updated_at 新者胜（含回收站条目，删除也能同步）。 */
export function mergeSkills(localSkills, remoteSkills) {
  const byId = new Map();
  for (const s of [...remoteSkills, ...localSkills]) {
    if (!s || !s.id) continue;
    const cur = byId.get(s.id);
    if (!cur || String(s.updated_at || '') >= String(cur.updated_at || '')) byId.set(s.id, s);
  }
  return [...byId.values()];
}

/**
 * 双向同步：拉取远端 -> 合并 -> 推回 Gist。
 * makePayload(skills) 生成导出格式；parsePayload(text) 解析远端内容为 skills 数组。
 */
export async function gistSync({ localSkills, makePayload, parsePayload }) {
  if (!gistConfig.token) throw new Error('还没填 GitHub Token');
  const gist = await ensureGist(makePayload(localSkills));
  const file = gist.files?.[GIST_FILENAME];
  let remoteSkills = [];
  if (file) {
    const text = file.truncated && file.raw_url
      ? await (await fetch(file.raw_url)).text()
      : (file.content || '');
    if (text.trim()) remoteSkills = parsePayload(text);
  }
  const merged = mergeSkills(localSkills, remoteSkills);
  await gh(`/gists/${gist.id}`, {
    method: 'PATCH',
    body: { files: { [GIST_FILENAME]: { content: JSON.stringify(makePayload(merged), null, 2) } } },
  });
  gistConfig.lastSync = new Date().toISOString();
  return { skills: merged, gistId: gist.id, remoteCount: remoteSkills.length };
}
