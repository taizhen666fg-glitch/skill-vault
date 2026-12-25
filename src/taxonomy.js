// taxonomy.js — 用途分类体系（纯数据 + 查询工具，无副作用）
//
// 设计原则（太真的偏好）：越干净越好，首页只显示有货的大类，一步步往下点。
// 所以这里只维护「大类 -> 小分类」两级，不做第三级；小分类宁可合并也不堆空分类。
// 14 大类固定（顺序即首页展示顺序），小分类总量约 130 个。
//
// 兼容：旧版小分类名（如「前端」「PPT」）通过 SUBCATEGORY_ALIASES 映射到新名，
// store.js / classify.js 在读入旧数据时用 normalizeSubcategory() 自动迁移，
// 已入库的 skill 不会因为改名变成无分类。

/** 大类 -> 小分类列表。顺序有意义：大类顺序 = 首页顺序，小分类顺序 = 二级页顺序。 */
export const TAXONOMY = {
  '开发编程': ['前端开发', '后端开发', '移动端开发', '小程序开发', '代码审查', '调试排错', '测试', 'DevOps与部署', '数据库', 'API与接口', '架构设计', '代码生成'],
  '设计': ['UI/UX设计', '平面设计', '品牌与Logo', '动效设计', '图标与插画', '版式排版', '色彩与字体', '设计系统', '原型与线框'],
  '视频': ['视频生成', '视频剪辑', '字幕与配音', '直播', '短视频运营', '数字人', '视频特效', '转场与模板', '视频分析'],
  '音频': ['语音合成', '声音克隆', '语音识别', '音乐生成', '音频编辑', '配音', '播客', '音效'],
  '图片': ['图片生成', '图片编辑', '抠图与去背景', '海报设计', '图片放大修复', '风格转换', '证件照', '壁纸与头像', '图片识别'],
  '文案写作': ['文章写作', '营销文案', '小说与剧本', '翻译', '摘要总结', '改写润色', '标题与取名', '诗歌歌词', '简历文案', '学术写作'],
  '办公': ['PPT演示', '文档处理', '文档修订', '表格处理', '会议纪要', '邮件处理', '日程管理', '笔记整理', 'PDF处理', '合同与公文'],
  '数据': ['数据分析', '数据可视化', '爬虫采集', '搜索检索', '数据清洗', '报表', '统计预测', '数据标注', '舆情监测'],
  '营销': ['社媒运营', 'SEO', '广告投放', '电商运营', '私域运营', '品牌推广', '直播带货', '用户增长', '市场调研'],
  '自动化': ['工作流编排', '浏览器自动化', '定时任务', '机器人/RPA', '桌面自动化', '消息自动化', '文件自动化', '智能家居'],
  '工具': ['文件处理', '格式转换', '效率工具', '系统工具', '压缩解压', '截图录屏', '下载工具', '密码管理', '备份同步', '网络工具'],
  'AI模型': ['Skill合集', 'Skill管理', '模型调用', '提示词', 'Agent智能体', 'MCP', 'RAG知识库', '模型微调', '模型评测', '多模态'],
  '生活': ['旅行规划', '美食菜谱', '健康健身', '学习教育', '理财记账', '购物比价', '家居生活', '宠物', '娱乐游戏'],
  '安全': ['安全审查', '隐私保护', '加密解密', '逆向分析', '漏洞检测', '账号安全', '合规审计', '反诈骗'],
};

/** 14 个大类名（有序）。 */
export const CATEGORIES = Object.keys(TAXONOMY);

/** 结构化大类列表，给需要渲染分类树的 UI 用：[{ name, subcategories }]。 */
export const CATEGORY_TREE = CATEGORIES.map((name) => ({
  name,
  subcategories: [...TAXONOMY[name]],
}));

/** 小分类总数。 */
export const SUBCATEGORY_COUNT = CATEGORIES.reduce((n, c) => n + TAXONOMY[c].length, 0);

/** 识别不出来时的兜底分类（保守归到工具/效率工具，用户可手动改）。 */
export const DEFAULT_CATEGORY = '工具';
export const DEFAULT_SUBCATEGORY = '效率工具';

/**
 * Skill 的「类型」与「用途分类」是两个维度：
 * 类型回答"这是什么形态"，分类回答"拿来干什么"。
 * 例如 GPT-SoVITS 类型是开源项目、分类是音频/声音克隆。
 */
export const TYPES = ['Agent Skill', 'Prompt', 'MCP', '脚本', '工作流', '插件', '开源项目', '合集'];

/** 每种类型的判定说明，给 UI 做提示、给 classify.js 做依据文档。 */
export const TYPE_HINTS = {
  'Agent Skill': 'SKILL.md 形态，给 Agent 装的能力包',
  'Prompt': '提示词模板，复制到对话里用',
  'MCP': 'MCP Server，给 Agent 接外部工具/数据源',
  '脚本': '可直接运行的 .py/.sh/.js 等脚本',
  '工作流': 'n8n/Dify/Coze 等编排好的流程',
  '插件': '浏览器/编辑器/软件的扩展插件',
  '开源项目': 'GitHub 上的完整项目，需要自己部署或运行',
  '合集': 'Awesome 列表或官方 skills 仓库，一包很多个',
};

/** 旧版小分类名 -> 新名（旧数据迁移用，不要删）。 */
export const SUBCATEGORY_ALIASES = {
  '前端': '前端开发', '后端': '后端开发', '移动端': '移动端开发',
  'DevOps': 'DevOps与部署', 'API': 'API与接口',
  '平面设计': '平面设计', '品牌': '品牌与Logo', '动效': '动效设计', '图标': '图标与插画',
  '剪辑': '视频剪辑', '字幕': '字幕与配音',
  '音乐': '音乐生成',
  '抠图': '抠图与去背景', '海报': '海报设计',
  '写作': '文章写作', '摘要': '摘要总结', '文案': '营销文案',
  'PPT': 'PPT演示', '文档': '文档处理', '表格': '表格处理', '会议': '会议纪要', '邮件': '邮件处理',
  '爬虫': '爬虫采集', '可视化': '数据可视化', '搜索': '搜索检索',
  '广告': '广告投放', '电商': '电商运营',
  '工作流': '工作流编排', '机器人': '机器人/RPA',
  '转换': '格式转换', '效率': '效率工具', '系统': '系统工具',
  'Agent': 'Agent智能体',
  '旅行': '旅行规划', '美食': '美食菜谱', '健康': '健康健身', '学习': '学习教育',
  '审查': '安全审查', '隐私': '隐私保护', '加密': '加密解密',
};

/** 小分类 -> 所属大类 的反查表（同名小分类不存在，构建时以后出现者为准并在开发期可查）。 */
export const SUBCATEGORY_INDEX = (() => {
  const idx = {};
  for (const cat of CATEGORIES) for (const sub of TAXONOMY[cat]) idx[sub] = cat;
  return idx;
})();

export function isValidCategory(category) {
  return Object.prototype.hasOwnProperty.call(TAXONOMY, category);
}

export function isValidSubcategory(category, subcategory) {
  return isValidCategory(category) && TAXONOMY[category].includes(subcategory);
}

/** 由小分类反查大类；查不到返回 null。 */
export function categoryOfSubcategory(subcategory) {
  return SUBCATEGORY_INDEX[normalizeSubcategoryName(subcategory)] || null;
}

/** 把旧小分类名换成新名；本来就是新名或未知则原样返回。 */
export function normalizeSubcategoryName(subcategory = '') {
  return SUBCATEGORY_ALIASES[subcategory] || subcategory;
}

/**
 * 把任意 (category, subcategory) 修成合法组合：
 * - 大类合法、小分类属于该大类 -> 原样（旧名先换新名）
 * - 大类合法、小分类不属于它 -> 保留大类，小分类取该大类第一个
 * - 大类不合法、但小分类能反查到大类 -> 用反查结果
 * - 都不合法 -> 兜底 工具/效率工具
 */
export function normalizeClassification(category, subcategory) {
  const sub = normalizeSubcategoryName(subcategory || '');
  if (isValidCategory(category)) {
    return {
      category,
      subcategory: TAXONOMY[category].includes(sub) ? sub : TAXONOMY[category][0],
    };
  }
  const owner = SUBCATEGORY_INDEX[sub];
  if (owner) return { category: owner, subcategory: sub };
  return { category: DEFAULT_CATEGORY, subcategory: DEFAULT_SUBCATEGORY };
}
