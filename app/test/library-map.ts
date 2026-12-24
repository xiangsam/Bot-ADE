// A made-up project as large as real ones get, with long names in Chinese and a few blocks that much
// hangs on: what the diagram has to stay readable for.
const B: [area: number, name: string, files: number, uses: number[]][] = [
  [0, "借还流程编排（daily circulation）", 12, [4, 5, 14, 17, 18, 20, 21, 23]],
  [0, "分馆快速上架编排（branch express）", 7, [4, 14, 15, 17, 20]],
  [0, "离线盘点与重放", 8, [4, 14, 17, 23]],
  [0, "多馆并行调拨流程（inter-branch）", 0, []],
  [0, "馆藏变更与版本读取", 12, [0, 5, 11, 12, 14, 17, 18, 19, 20, 22, 23]],
  [0, "工作队列、预约义务与书目迁移", 9, [17, 22, 23]],
  [1, "馆员工作台界面", 8, [9]],
  [1, "部署与登录入口", 19, [9, 23]],
  [1, "咨询助手服务", 8, [9, 19]],
  [1, "工作台本地服务", 11, [4, 5, 20, 22]],
  [2, "借阅时间线", 13, [17, 20]],
  [2, "热门书目快照", 5, [19, 22]],
  [3, "全量导入与发布检查", 9, [18, 20, 23]],
  [3, "按馆并行同步", 11, [4, 18]],
  [4, "分类树与增量归类", 16, [17, 22]],
  [4, "召回与关联排序", 13, [17, 19]],
  [4, "主题优化、健康评估与事实护栏", 13, [14, 17, 19]],
  [4, "领域规则与生命周期", 10, [23]],
  [5, "远端目录协议适配", 7, [22, 23]],
  [5, "数据来源与推荐模型网关", 14, [21, 23]],
  [5, "运行观测、追踪与反馈收集", 9, [22]],
  [5, "通知与短信", 3, [23]],
  [6, "本地存储、锁与保留清理", 10, [23]],
  [6, "配置、通用工具与审计", 18, []],
];
const AREAS = ["馆藏构建与运营流程", "工作台与咨询助手", "异步衍生数据", "远端发布与同步", "分类算法与领域规则", "外部集成、模型网关与观测", "基础存储、锁与配置"];
export const LIBRARY = {
  state: "map", git: true, file: "ARCHITECTURE.md", inside: "", title: "Library", intro: "",
  areas: AREAS.map((name) => ({ name, text: `${name}。` })),
  blocks: B.map(([a, name, files, uses], i) => ({ id: `b${i}`, area: AREAS[a]!, name, purpose: `${name}。`, paths: files ? [`src/b${i}/**`] : [], planned: !files || undefined, decisions: [], files, uses: [], links: uses.map((u) => ({ id: `b${u}`, file: `src/b${i}/main.py` })) })),
  problems: [], touched: [], outside: [], removed: [],
};
