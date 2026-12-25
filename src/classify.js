// classify.js — 自动识别：输入 skill 文本 / 链接 / 文件名，输出结构化信息。
//
// 主入口 recognize(input) -> {
//   name, type, category, subcategory, description, tags, installCommand,
//   sourceUrl, confidence (0~1), reasons: string[]   // reasons 给 UI 展示"为什么这样分"
// }
// 兼容旧接口：classify(text)、detectType(text,url)、parseSkillMd(content,fallback)、makeSkill(partial)。
// makeSkill 产出的是入库/云端 schema 字段（source_url / install_cmd / updated_at），与导出 JSON 格式对齐。
//
// 保守原则：
// - 安装命令只从用户提供的文本里"摘"，绝不凭链接/名称编造（摘不到就留空）。
// - 链接只认用户给的，不根据名称猜 GitHub URL。
// - 关键词证据不足时归 工具/效率工具 并把 confidence 压低，让 UI 提示用户确认。

import {
  TAXONOMY, TYPES, DEFAULT_CATEGORY, DEFAULT_SUBCATEGORY, normalizeClassification,
} from './taxonomy.js';

/* ------------------------------------------------------------------ 关键词规则
 * [正则, 大类, 小分类, 权重]。权重：强特征词 3，普通词 1~2。
 * 名称里命中按 3 倍、标签 2 倍、正文 1 倍计分（见 classifyDetailed）。
 * 规则顺序不决定结果（按总分），但同分时靠前的先赢，所以强特征放前面。
 */
const RULES = [
  // 设计
  [/ui[\s/-]?ux|界面设计|交互设计|figma|sketch|设计系统|design\s?system/i, '设计', 'UI/UX设计', 3],
  [/logo|品牌设计|vi设计|视觉识别/i, '设计', '品牌与Logo', 3],
  [/图标|icon|插画|illustration/i, '设计', '图标与插画', 2],
  [/动效|motion|动画设计|lottie/i, '设计', '动效设计', 2],
  [/排版|版式|typography|字体|配色|色彩/i, '设计', '版式排版', 2],
  [/线框|原型图|wireframe|prototype/i, '设计', '原型与线框', 2],
  [/平面设计|海报设计|画册|名片设计/i, '设计', '平面设计', 2],
  // 视频
  [/视频生成|text.?to.?video|图生视频|文生视频|sora|可灵|kling|runway|pika/i, '视频', '视频生成', 3],
  [/剪辑|premiere|剪映|ffmpeg|视频编辑/i, '视频', '视频剪辑', 2],
  [/字幕|subtitle|whisper.*字幕|自动字幕/i, '视频', '字幕与配音', 3],
  [/数字人|虚拟主播|avatar.*video/i, '视频', '数字人', 3],
  [/直播推流|obs|直播间/i, '视频', '直播', 2],
  [/短视频|抖音.*(运营|脚本)|快手/i, '视频', '短视频运营', 2],
  // 音频
  [/声音克隆|voice\s?clon|音色克隆|so-?vits|sovits|gpt-?sovits/i, '音频', '声音克隆', 3],
  [/语音合成|text.?to.?speech|\btts\b|朗读/i, '音频', '语音合成', 3],
  [/语音识别|speech.?to.?text|\basr\b|转写|听写/i, '音频', '语音识别', 3],
  [/音乐生成|作曲|suno|udio|歌曲生成/i, '音频', '音乐生成', 3],
  [/配音|dubbing|旁白/i, '音频', '配音', 2],
  [/播客|podcast/i, '音频', '播客', 2],
  [/音频编辑|混音|降噪|audacity/i, '音频', '音频编辑', 2],
  // 图片
  [/图片生成|文生图|text.?to.?image|midjourney|stable\s?diffusion|flux|绘图|生图/i, '图片', '图片生成', 3],
  [/抠图|去背景|remove\s?bg|背景移除/i, '图片', '抠图与去背景', 3],
  [/图片放大|超分辨率|upscal|老照片修复|图片修复/i, '图片', '图片放大修复', 3],
  [/证件照/i, '图片', '证件照', 3],
  [/壁纸|头像生成/i, '图片', '壁纸与头像', 2],
  [/风格转换|style\s?transfer|照片.*(动漫|油画)风/i, '图片', '风格转换', 2],
  [/图片识别|ocr|图像识别|看图/i, '图片', '图片识别', 2],
  [/修图|图片编辑|photo\s?edit|ps插件|photoshop/i, '图片', '图片编辑', 2],
  [/海报/i, '图片', '海报设计', 1],
  // 文案写作
  [/翻译|translate|translation|译文/i, '文案写作', '翻译', 3],
  [/摘要|总结|summary|summar/i, '文案写作', '摘要总结', 2],
  [/润色|改写|rewrite|polish/i, '文案写作', '改写润色', 2],
  [/小说|剧本|故事创作|网文/i, '文案写作', '小说与剧本', 2],
  [/营销文案|广告文案|种草文案|卖点/i, '文案写作', '营销文案', 3],
  [/简历|resume|\bcv\b/i, '文案写作', '简历文案', 2],
  [/论文|学术|文献/i, '文案写作', '学术写作', 2],
  [/标题|取名|起名|命名/i, '文案写作', '标题与取名', 1],
  [/写作|文章|博客|公众号.*文/i, '文案写作', '文章写作', 1],
  // 办公
  [/ppt|幻灯|演示文稿|slides|presentation/i, '办公', 'PPT演示', 3],
  [/文档修订|修订.*(文档|ppt|演示)|保留.*(原有|素材).*改/i, '办公', '文档修订', 3],
  [/excel|表格|spreadsheet|csv处理/i, '办公', '表格处理', 3],
  [/会议纪要|会议记录|meeting\s?notes/i, '办公', '会议纪要', 3],
  [/邮件|email|邮箱/i, '办公', '邮件处理', 2],
  [/pdf/i, '办公', 'PDF处理', 2],
  [/日程|日历|calendar|待办|todo/i, '办公', '日程管理', 2],
  [/笔记|notion|obsidian|知识管理/i, '办公', '笔记整理', 2],
  [/合同|公文|标书/i, '办公', '合同与公文', 2],
  [/文档|word|markdown/i, '办公', '文档处理', 1],
  // 数据
  [/爬虫|crawl|scrap|抓取数据|采集数据/i, '数据', '爬虫采集', 3],
  [/数据可视化|图表|chart|dashboard|看板/i, '数据', '数据可视化', 3],
  [/数据清洗|data\s?clean|etl/i, '数据', '数据清洗', 3],
  [/数据分析|data\s?analysis|pandas|数据挖掘/i, '数据', '数据分析', 2],
  [/搜索|检索|search|搜索引擎/i, '数据', '搜索检索', 1],
  [/报表|report.*生成/i, '数据', '报表', 2],
  [/舆情|热点监测|趋势监测/i, '数据', '舆情监测', 2],
  // 营销
  [/小红书|社媒|社交媒体|social\s?media|自媒体运营/i, '营销', '社媒运营', 3],
  [/seo|搜索引擎优化/i, '营销', 'SEO', 3],
  [/电商|淘宝|拼多多|亚马逊|shopify|商品上架/i, '营销', '电商运营', 3],
  [/广告投放|投流|信息流广告/i, '营销', '广告投放', 3],
  [/直播带货/i, '营销', '直播带货', 3],
  [/私域|社群运营|微信群运营/i, '营销', '私域运营', 2],
  [/用户增长|拉新|growth/i, '营销', '用户增长', 2],
  [/市场调研|竞品分析|行业调研/i, '营销', '市场调研', 2],
  // 自动化
  [/浏览器自动化|playwright|puppeteer|selenium/i, '自动化', '浏览器自动化', 3],
  [/工作流|workflow|n8n|dify|coze|扣子/i, '自动化', '工作流编排', 2],
  [/定时任务|cron|schedule.*task/i, '自动化', '定时任务', 3],
  [/\brpa\b|机器人流程/i, '自动化', '机器人/RPA', 3],
  [/桌面自动化|键鼠|自动点击|按键精灵/i, '自动化', '桌面自动化', 2],
  [/智能家居|home\s?assistant/i, '自动化', '智能家居', 3],
  [/自动化|automation/i, '自动化', '工作流编排', 1],
  // 开发编程
  [/前端|frontend|react|vue|angular|css|html|tailwind/i, '开发编程', '前端开发', 2],
  [/后端|backend|node\.?js|django|spring|服务端/i, '开发编程', '后端开发', 2],
  [/移动端|安卓|android|ios|flutter|react\s?native|app开发/i, '开发编程', '移动端开发', 2],
  [/小程序|微信小程序/i, '开发编程', '小程序开发', 3],
  [/代码审查|code\s?review|代码评审/i, '开发编程', '代码审查', 3],
  [/调试|debug|排错|bug.*(定位|修复)/i, '开发编程', '调试排错', 2],
  [/单元测试|自动化测试|unit\s?test|e2e|测试用例/i, '开发编程', '测试', 2],
  [/devops|docker|kubernetes|k8s|ci\/cd|部署/i, '开发编程', 'DevOps与部署', 2],
  [/数据库|mysql|postgres|mongodb|redis|\bsql\b/i, '开发编程', '数据库', 2],
  [/api|接口|restful|graphql|逆向.*api|reverse.*api/i, '开发编程', 'API与接口', 2],
  [/架构设计|系统设计|architecture/i, '开发编程', '架构设计', 2],
  [/代码生成|生成代码|code\s?gen|copilot|编程助手/i, '开发编程', '代码生成', 2],
  // AI模型
  [/skill.*(合集|大全|列表)|awesome.*skill|skills?\s?(合集|仓库|collection)/i, 'AI模型', 'Skill合集', 3],
  [/skill.*(管理|manager|仓库管理)|技能管理/i, 'AI模型', 'Skill管理', 3],
  [/\bmcp\b|model\s?context\s?protocol/i, 'AI模型', 'MCP', 3],
  [/提示词|prompt/i, 'AI模型', '提示词', 2],
  [/智能体|\bagent\b|multi-?agent/i, 'AI模型', 'Agent智能体', 2],
  [/\brag\b|知识库问答|向量检索|embedding/i, 'AI模型', 'RAG知识库', 3],
  [/微调|fine-?tun|lora|训练模型/i, 'AI模型', '模型微调', 3],
  [/模型评测|benchmark|模型对比/i, 'AI模型', '模型评测', 2],
  [/多模态|multimodal|视觉模型|vlm/i, 'AI模型', '多模态', 2],
  [/大模型|llm|gpt|claude|gemini|模型调用|api.*模型/i, 'AI模型', '模型调用', 1],
  // 工具
  [/格式转换|convert|转码|文件转换/i, '工具', '格式转换', 2],
  [/文件处理|批量重命名|文件整理|磁盘整理/i, '工具', '文件处理', 2],
  [/压缩|解压|zip|rar/i, '工具', '压缩解压', 2],
  [/截图|录屏|screen\s?(shot|record)/i, '工具', '截图录屏', 2],
  [/下载器|视频下载|批量下载/i, '工具', '下载工具', 2],
  [/密码管理|password\s?manager/i, '工具', '密码管理', 3],
  [/备份|同步盘|文件同步/i, '工具', '备份同步', 2],
  [/系统工具|windows.*(优化|工具)|注册表|winrust/i, '工具', '系统工具', 2],
  [/效率工具|效率|toolbox|工具箱/i, '工具', '效率工具', 1],
  // 生活
  [/旅行|旅游|行程规划|travel/i, '生活', '旅行规划', 2],
  [/菜谱|做菜|美食|recipe/i, '生活', '美食菜谱', 2],
  [/健身|健康|减肥|运动计划/i, '生活', '健康健身', 2],
  [/学习|教育|背单词|刷题|辅导/i, '生活', '学习教育', 1],
  [/记账|理财|预算/i, '生活', '理财记账', 2],
  [/购物|比价|优惠券|价格监测/i, '生活', '购物比价', 2],
  [/游戏|game/i, '生活', '娱乐游戏', 1],
  // 安全
  [/安全审查|代码审计|security\s?audit/i, '安全', '安全审查', 3],
  [/逆向工程|reverse\s?engineer|反编译/i, '安全', '逆向分析', 2],
  [/漏洞|vulnerab|渗透测试|pentest/i, '安全', '漏洞检测', 3],
  [/加密|解密|encrypt|decrypt/i, '安全', '加密解密', 2],
  [/隐私|privacy|脱敏/i, '安全', '隐私保护', 2],
  [/反诈|诈骗识别/i, '安全', '反诈骗', 3],
];

/** 标签词典：命中即打标签（只打文本里真出现的，不臆测）。 */
const TAG_WORDS = [
  'Claude', 'ChatGPT', 'GPT', 'Gemini', 'DeepSeek', 'MCP', 'Agent', 'Prompt', 'Skill',
  'GitHub', '开源', '免费', '中文', 'Windows', 'Mac', 'Android', 'iOS', 'Web',
  'Python', 'JavaScript', 'TypeScript', 'Rust', 'React', 'Vue', 'Docker',
  'n8n', 'Dify', 'Coze', 'Obsidian', 'Notion', 'Figma', '微信', '小红书', '抖音',
];

/* ------------------------------------------------------------------ 基础解析 */

/** 解析 YAML frontmatter（够用版：标量、引号、行内数组、块数组、> | 多行）。 */
export function parseFrontmatter(content = '') {
  const m = String(content).match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!m) return { data: {}, body: String(content) };
  const data = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z_][\w-]*):[ \t]*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    const val = raw.trim();
    if (val === '>' || val === '|' || val === '>-' || val === '|-') {
      const buf = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) buf.push(lines[++i].trim());
      data[key] = buf.join(val.startsWith('>') ? ' ' : '\n');
    } else if (val.startsWith('[') && val.endsWith(']')) {
      data[key] = val.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
    } else if (val === '') {
      const buf = [];
      while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
        buf.push(unquote(lines[++i].replace(/^\s*-\s+/, '').trim()));
      }
      data[key] = buf.length ? buf : '';
    } else {
      data[key] = unquote(val);
    }
  }
  return { data, body: String(content).slice(m[0].length) };
}

function unquote(s) {
  return s.replace(/^["']([\s\S]*)["']$/, '$1').trim();
}

/** 解析 SKILL.md：frontmatter 的 name/description/tags，缺了就从标题/首段兜底。 */
export function parseSkillMd(content = '', fallbackName = '未命名 Skill') {
  const { data, body } = parseFrontmatter(content);
  let name = (typeof data.name === 'string' && data.name) || '';
  let description = (typeof data.description === 'string' && data.description) || '';
  let tags = [];
  if (Array.isArray(data.tags)) tags = data.tags;
  else if (typeof data.tags === 'string' && data.tags) {
    tags = data.tags.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean);
  }
  if (!name) name = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackName;
  if (!description) {
    const first = body.split('\n').map((s) => s.trim())
      .find((s) => s && !s.startsWith('#') && !s.startsWith('```') && !s.startsWith('!['));
    description = (first || '').replace(/[*_`>[\]()]/g, '').slice(0, 200);
  }
  return { name, description, tags };
}

/** 从文本里找第一个链接；GitHub 链接额外拆 owner/repo。找不到返回 null。 */
export function parseUrl(text = '') {
  const m = String(text).match(/https?:\/\/[^\s<>"')\]]+/i);
  if (!m) return null;
  const url = m[0].replace(/[，。；、]+$/, '');
  const gh = url.match(/github\.com\/([\w.-]+)\/([\w.-]+)/i);
  return {
    url,
    isGitHub: !!gh,
    owner: gh ? gh[1] : '',
    repo: gh ? gh[2].replace(/\.git$/i, '') : '',
  };
}

/**
 * 从文本里摘安装命令：只认明确写出来的命令（代码块或行内），不编造。
 * 认：npx skills add / npx -y @scope/pkg / git clone / pip install / npm i(nstall) /
 *     pnpm add / yarn add / cargo install / brew install / uvx / docker run / Muse mcp add
 */
export function extractInstallCommand(text = '') {
  const t = String(text);
  const patterns = [
    /npx\s+(?:-y\s+)?skills\s+add\s+[^\s`'"]+(?:\s+--[\w-]+(?:\s+\S+)?)*/i,
    /Muse\s+mcp\s+add\s+[^\n`]+/i,
    /git\s+clone\s+https?:\/\/[^\s`'"]+/i,
    /(?:pip3?|uv\s+pip)\s+install\s+[^\n`#]+/i,
    /(?:npm\s+(?:i|install)|pnpm\s+add|yarn\s+add)\s+(?:-g\s+)?[^\n`#]+/i,
    /cargo\s+install\s+[\w-]+/i,
    /brew\s+install\s+[\w@./-]+/i,
    /uvx\s+[\w@./-]+/i,
    /docker\s+run\s+[^\n`]+/i,
    /npx\s+-y\s+@[\w.-]+\/[\w.-]+/i,
  ];
  for (const re of patterns) {
    const hit = t.match(re)?.[0]?.trim().replace(/\s+/g, ' ');
    if (hit) return hit.slice(0, 300);
  }
  return '';
}

/* ------------------------------------------------------------------ 分类与类型 */

/**
 * 带权重的关键词归类。name 命中 ×3、tags ×2、其余文本 ×1。
 * 返回 { category, subcategory, score, confidence, reasons }。
 */
export function classifyDetailed({ name = '', description = '', tags = [], text = '' } = {}) {
  const fields = [
    { label: '名称', weight: 3, value: name },
    { label: '标签', weight: 2, value: (tags || []).join(' ') },
    { label: '描述', weight: 1, value: description },
    { label: '正文', weight: 1, value: text },
  ];
  const scores = new Map(); // "大类/小分类" -> {category, subcategory, score, reasons[]}
  for (const [re, category, subcategory, w] of RULES) {
    for (const f of fields) {
      if (!f.value) continue;
      const hits = f.value.match(new RegExp(re.source, 'gi'));
      if (!hits) continue;
      const key = `${category}/${subcategory}`;
      const entry = scores.get(key) || { category, subcategory, score: 0, reasons: [] };
      entry.score += w * f.weight * Math.min(hits.length, 3); // 同词刷屏不加分
      entry.reasons.push(`${f.label}命中「${hits[0]}」`);
      scores.set(key, entry);
    }
  }
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  if (!ranked.length) {
    return {
      category: DEFAULT_CATEGORY, subcategory: DEFAULT_SUBCATEGORY,
      score: 0, confidence: 0.2, reasons: ['没找到明确关键词，先放工具/效率工具，请手动确认'],
    };
  }
  const best = ranked[0];
  const runnerUp = ranked[1]?.score || 0;
  // 置信度：分数越高、与第二名拉开越大，越可信；封顶 0.95（关键词法不装满分）
  const confidence = Math.min(0.95, 0.35 + best.score * 0.06 + (best.score - runnerUp) * 0.04);
  return { ...best, confidence: Number(confidence.toFixed(2)), reasons: best.reasons.slice(0, 4) };
}

/** 旧接口：classify(text) -> { category, subcategory, confidence, reasons } */
export function classify(text = '') {
  const r = classifyDetailed({ text: String(text) });
  return { category: r.category, subcategory: r.subcategory, confidence: r.confidence, reasons: r.reasons };
}

/**
 * 判定类型。证据优先级：文件名 > 明确自称（MCP/合集/Prompt…）> 链接形态 > 兜底 Agent Skill。
 * filename 可传（如 "SKILL.md"、"xxx.py"、"mcp.json"、"workflow.json"）。
 */
export function detectType(text = '', url = '', filename = '') {
  const t = `${text} ${url}`.toLowerCase();
  const fn = String(filename).toLowerCase();
  const gh = parseUrl(url || text);

  if (/(^|\/)skill\.md$/.test(fn)) return 'Agent Skill';
  if (/mcp.*\.json$|\.mcp\.json$/.test(fn)) return 'MCP';
  if (/\.(py|sh|bash|zsh|ps1|bat|rb|pl)$/.test(fn)) return '脚本';
  if (/\.(prompt|prompt\.md|txt)$/.test(fn) && /prompt|提示词/.test(fn)) return 'Prompt';
  if (/workflow.*\.json$|n8n.*\.json$/.test(fn)) return '工作流';

  if (/\bmcp\b|model\s?context\s?protocol|mcp\s?server/.test(t)) return 'MCP';
  if (/awesome[-\s]|合集|collection|大全|awesome-list/.test(t)) return '合集';
  // 官方/组织 skills 仓库（如 anthropics/skills、google/skills）本质是合集
  if (gh?.isGitHub && /^(skills?|agent-skills|claude-skills)$/i.test(gh.repo)) return '合集';
  if (/开源项目|open[-\s]?source\s?project/.test(t)) return '开源项目';
  if (/提示词|prompt\s?(模板|template|合集|库)|system\s?prompt/.test(t)) return 'Prompt';
  if (/工作流|workflow|n8n|dify|coze/.test(t) && !/skill\.md/.test(t)) return '工作流';
  if (/插件|plugin|extension|浏览器扩展|vscode\s?扩展/.test(t)) return '插件';
  if (/脚本|script|\.py\b|\.sh\b/.test(t)) return '脚本';
  if (/skill\.md|agent\s?skill|技能包/.test(t)) return 'Agent Skill';
  if (gh?.isGitHub) {
    // GitHub 仓库：名字带 skill 的按 Agent Skill，其余保守按开源项目
    return /skill/.test(gh.repo.toLowerCase()) ? 'Agent Skill' : '开源项目';
  }
  return 'Agent Skill';
}

/** 从文本抽标签：frontmatter 标签优先，其次词典命中，最后补大类/小分类。去重、封顶 8 个。 */
export function extractTags({ name = '', description = '', text = '', tags = [], category = '', subcategory = '' } = {}) {
  const hay = `${name} ${description} ${text}`;
  const out = [];
  const push = (tag) => { if (tag && !out.includes(tag) && out.length < 8) out.push(tag); };
  (tags || []).forEach(push);
  for (const w of TAG_WORDS) {
    if (new RegExp(`(^|[^A-Za-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z]|$)`, 'i').test(hay)) push(w);
  }
  push(subcategory);
  push(category);
  return out;
}


/* 场景：一句话适用场景 + 中文场景词/同义词，供模糊搜索（搜“做视频”命中） */
export const SCENE_SYNONYMS = {
  '做视频':['视频','剪辑','短片','vlog','动画'], '声音克隆':['语音合成','克隆声音','tts','配音'],
  '保留格式':['保留原格式','改版','文档修订','ppt','word','办公文档'], '写文案':['文案','写作','文章'],
  '做图':['图片','生图','海报','设计'], '编程':['代码','开发','debug','api'], '整理skill':['skill管理','技能管理','合集'],
};
export function extractScene({name='',description='',category='',subcategory='',tags=[]}={}) {
  const hay=`${name} ${description} ${category} ${subcategory} ${(tags||[]).join(' ')}`.toLowerCase();
  const kw=new Set([category,subcategory,...(tags||[])].filter(Boolean));
  for(const [scene,words] of Object.entries(SCENE_SYNONYMS)) if(words.some(w=>hay.includes(w.toLowerCase()))||hay.includes(scene)) {kw.add(scene); words.forEach(w=>kw.add(w));}
  const scene = description ? `适用于${subcategory||category}：${description.slice(0,60)}` : `适用于${category}/${subcategory}场景`;
  return {scene, scene_keywords:[...kw].slice(0,16)};
}

/* ------------------------------------------------------------------ 主入口 */

/**
 * 自动识别一条 skill。
 * input 可以是字符串（文本/链接/文件名混在一起也行），或对象：
 *   { text, content, url, source_url, filename, name, description, tags }
 * 返回 { name, type, category, subcategory, description, tags, installCommand,
 *        sourceUrl, confidence, reasons }
 */
export function recognize(input = '') {
  const obj = typeof input === 'string' ? { text: input } : (input || {});
  const rawText = [obj.text, obj.content].filter(Boolean).join('\n');
  const filename = obj.filename || obj.fileName || '';

  // 1) 链接：显式字段优先，其次从文本里找
  const urlInfo = parseUrl(obj.url || obj.source_url || obj.sourceUrl || '')
    || parseUrl(rawText);
  const sourceUrl = urlInfo?.url || '';

  // 2) SKILL.md / frontmatter
  const looksLikeMd = /---[\s\S]*?---/.test(rawText) || /\.md$/i.test(filename) || /^#\s/m.test(rawText);
  const parsed = looksLikeMd ? parseSkillMd(rawText, '') : { name: '', description: '', tags: [] };

  // 3) 名称：显式 > frontmatter/标题 > GitHub repo 名 > 文件名 > 文本首行（短）> 未命名
  let name = (obj.name || parsed.name || '').trim();
  const reasons = [];
  if (!name && urlInfo?.isGitHub) {
    // repo 名太泛（skills 之类）时带上 owner，如 anthropics/skills
    name = /^(skills?|agent-skills|claude-skills|awesome.*)$/i.test(urlInfo.repo)
      ? `${urlInfo.owner}/${urlInfo.repo}` : urlInfo.repo;
    reasons.push(`名称取自 GitHub 仓库 ${urlInfo.owner}/${urlInfo.repo}`);
  }
  if (!name) {
    const addCmd = rawText.match(/npx\s+(?:-y\s+)?skills\s+add\s+([\w.-]+\/[\w.-]+)/i)?.[1];
    if (addCmd) { name = addCmd; reasons.push('名称取自安装命令里的仓库'); }
  }
  if (!name && filename) {
    name = filename.replace(/\.(md|txt|json|py|sh|js|ts|zip)$/i, '');
    reasons.push('名称取自文件名');
  }
  if (!name) {
    const firstLine = rawText.split('\n').map((s) => s.trim()).find(Boolean) || '';
    if (firstLine && firstLine.length <= 40 && !/^https?:\/\//.test(firstLine)) name = firstLine;
  }
  if (!name) name = '未命名 Skill';

  // 4) 描述：显式 > frontmatter > 正文首段（去掉链接本身）
  let description = (obj.description || parsed.description || '').trim();
  if (!description && rawText && rawText.trim() !== sourceUrl) {
    description = rawText.replace(sourceUrl, '').split('\n').map((s) => s.trim())
      .find((s) => s && s !== name && !s.startsWith('#') && !s.startsWith('```')) || '';
    description = description.slice(0, 200);
  }

  // 5) 类型 / 分类 / 标签 / 安装命令
  const type = obj.type && TYPES.includes(obj.type)
    ? obj.type
    : detectType(`${name}\n${description}\n${rawText}`, sourceUrl, filename);
  let cls = (obj.category)
    ? { ...normalizeClassification(obj.category, obj.subcategory), confidence: 1, reasons: ['用户已指定分类'] }
    : classifyDetailed({ name, description, tags: obj.tags || parsed.tags, text: rawText });
  // 类型本身是强证据：合集/MCP 没别的关键词时，别掉进工具兜底
  if (!obj.category && cls.score === 0 && (type === '合集' || type === 'MCP')) {
    cls = {
      category: 'AI模型', subcategory: type === '合集' ? 'Skill合集' : 'MCP',
      score: 0, confidence: 0.6, reasons: [`类型是${type}，先归 AI模型/${type === '合集' ? 'Skill合集' : 'MCP'}`],
    };
  }
  const tags = extractTags({
    name, description, text: rawText, tags: obj.tags || parsed.tags,
    category: cls.category, subcategory: cls.subcategory,
  });
  const installCommand = obj.installCommand || obj.install_cmd || extractInstallCommand(rawText);
  const sceneInfo = extractScene({name,description,category:cls.category,subcategory:cls.subcategory,tags});

  return {
    name,
    type,
    category: cls.category,
    subcategory: cls.subcategory,
    description,
    tags,
    installCommand,
    scene: obj.scene || sceneInfo.scene,
    scene_keywords: obj.scene_keywords?.length ? obj.scene_keywords : sceneInfo.scene_keywords,
    sourceUrl,
    confidence: cls.confidence,
    reasons: [...reasons, ...cls.reasons],
  };
}

/** recognize 的别名，语义更直白，UI 任选其一。 */
export const identifySkill = recognize;

/* ------------------------------------------------------------------ 入库对象 */

export function newId() {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/**
 * 把任意 partial 补全成可入库的 skill（字段与导出 JSON 格式一致）。
 * partial 可带 content（SKILL.md 原文）；没给 name/description 时会先 parseSkillMd。
 * 同时附带 camelCase 别名 installCommand/sourceUrl，方便新 UI 用（入库前 store 会剥掉）。
 */
export function makeSkill(partial = {}) {
  let p = { ...partial };
  if (p.content && (!p.name || !p.description)) {
    const parsed = parseSkillMd(p.content, p.name || '');
    p = { ...parsed, ...p, name: p.name || parsed.name, description: p.description || parsed.description, tags: p.tags?.length ? p.tags : parsed.tags };
  }
  const recognized = recognize({
    text: p.content || '',
    name: p.name, description: p.description, tags: p.tags,
    url: p.source_url || p.sourceUrl || '',
    filename: p.filename || '',
    type: p.type, category: p.category, subcategory: p.subcategory,
    installCommand: p.install_cmd || p.installCommand || '',
  });
  const now = new Date().toISOString();
  return {
    id: p.id || newId(),
    name: recognized.name,
    type: recognized.type,
    category: recognized.category,
    subcategory: recognized.subcategory,
    description: recognized.description,
    source_url: recognized.sourceUrl,
    install_cmd: recognized.installCommand,
    content: p.content || '',
    tags: recognized.tags,
    scene: p.scene || recognized.scene,
    scene_keywords: p.scene_keywords?.length ? p.scene_keywords : recognized.scene_keywords,
    favorite: !!p.favorite, pinned: !!p.pinned,
    parent_id: p.parent_id || null,
    is_collection: !!(p.is_collection || recognized.type==='合集'),
    child_count: p.child_count || 0,
    triggers: p.triggers || [], files: p.files || [], history: p.history || [],
    created_at: p.created_at || now,
    updated_at: p.updated_at || now,
    // camelCase 别名（非入库字段）
    sourceUrl: recognized.sourceUrl,
    installCommand: recognized.installCommand,
    confidence: recognized.confidence,
    reasons: recognized.reasons,
  };
}

// 供调试/测试查看规则规模
export const _internals = { RULES, TAXONOMY };
