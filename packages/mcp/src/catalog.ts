/**
 * MCP 工具清单（纯数据，不依赖 SDK）。网页的「API 与 MCP」页面展示用；
 * 测试会检查它和 server.ts 实际注册的工具一致。
 */
export interface ToolInfo {
  name: string;
  title: string;
  summary: string;
  /** 只在本机 stdio 模式提供（读写本地文件） */
  localOnly?: boolean;
}

export const MCP_TOOLS: ToolInfo[] = [
  { name: "get_account", title: "账号与额度", summary: "Token 主人和剩余额度" },
  { name: "list_models", title: "可用模型", summary: "模型、价格和支持的编辑操作" },
  { name: "list_templates", title: "场景模板", summary: "团队的场景模板" },
  { name: "search_products", title: "搜索商品", summary: "按 SKU 或名称找商品" },
  {name:"list_product_references",title:"商品参考图",summary:"查看已确认的商品角度"},
  {name:"confirm_product_reference",title:"收录参考图",summary:"把已核对的同商品结果加入参考图"},
  {name:"remove_product_reference",title:"移除参考图",summary:"按商品和参考图 ID 解除关联"},
  {name:"group_retouch_results",title:"精修批次",summary:"按商品把精修任务归入选图批次"},
  { name: "list_audio_models", title: "音频模型", summary: "查询内置音色、支持的音频用途与当前点数" },
  { name: "generate_audio", title: "音频与字幕", summary: "生成配音、配乐、音效或识别字幕" },
  { name: "render_film", title: "高清合成", summary: "按本人画布已保存的时间线合成 MP4" },
  {name:"save_local_edit",title:"保存本地结果",summary:"把处理后的图片、视频或原声保存到资产中心",localOnly:true},
  { name: "list_workflows", title: "工作流", summary: "画布里发布的工作流" },
  { name: "generate", title: "生成", summary: "场景图、白底图、自由生成、图生视频，默认等到出图" },
  { name: "edit_image", title: "编辑图片", summary: "抠图、扩图、放大、指令编辑、去文字" },
  { name: "get_task", title: "查任务", summary: "任务状态和结果，可等待完成" },
  { name: "list_tasks", title: "最近的任务", summary: "自己最近提交的任务" },
  { name: "create_batch", title: "批量生产", summary: "模板矩阵或工作流批量出图" },
  { name: "get_batch", title: "批次进度", summary: "进度统计和每个任务的结果" },
  { name: "view_image", title: "查看图片", summary: "把结果图取回来给助手看" },
  { name: "upload_image", title: "上传本地图片", summary: "把本机图片传上去编辑或做视频首帧", localOnly: true },
  { name: "download_file", title: "保存到本地", summary: "把结果保存到本机目录", localOnly: true },
];
