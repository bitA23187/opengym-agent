# openGym 私人 Agent 服务

私有部署只运行 `api/plugin/` 中的 HTTP MCP，授权和数据写入都由原 API 进程处理。上游的[本机 stdio 服务](../mcp/README.md)已原位归档，保留原路径供本机客户端、Nix 打包和兼容性测试使用。新增工具只在 HTTP 服务维护。

## ChatGPT 发现与工具 Metadata

账号侧目录名称仍为 **openGym 私人训练助手**。本地忽略的 `plugin.zip` 是账号侧的旧导出件，内含 `.codex-plugin/plugin.json` 和指向既有 App 的 `.app.json`。原简介、短描述和长描述共用一段以「搜索训练动作、读取计划」开头的训练文案。使用现有连接或 App 的设置更新以下文案，保留其名称、连接和可见范围。

| 字段 | 新文案 |
|---|---|
| 简介 | 管理个人训练和饮食记录，查看历史、训练进展与每日营养摄入。 |
| 短描述 | 训练记录、进度分析与饮食追踪 |
| 长描述 | OpenGym 连接你的私人训练和饮食记录。可记录动作、组数、次数、重量与 RIR，查看卧推等动作的历史表现，结合近期训练、目标和可用的恢复记录安排训练。可查每日热量和营养摄入、搜索动作和食物库，以及按原记录补录或修正。适合需要查询或变更个人数据的请求。 |

`initialize` 现在返回服务端标题、用途描述和以使用范围开头的 `instructions`。MCP 客户端可以把这些指引提供给模型，具体取决于宿主。模型可调用的工具通过 `tools/list` 提供名称、描述和输入 schema。标题和目录文案主要用于展示及发现，annotations 描述副作用以供宿主判断风险，OAuth scope 由服务端检查。部署后如需测免 @ 调用，应以实际 ChatGPT 路由为准。 [OpenAI 工具参考](https://developers.openai.com/plugins/reference) · [MCP 工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

### 查询范围与返回字段

工具标题使用中文。查询指定日期已有的排期用 `get_training_session`，只问当天时传 `days: 1`。继续逐组记录先读 `get_training_log`，再用 `preview_training_session`。补录一次已结束的训练用 `preview_training_update`。更正记录前先定位原始 ID 并读取明细。

- `get_nutrition` 的 `detail_level: "totals"` 适用于每日摄入、目标差额和区间趋势。保留日期、餐次 ID、来源、单位、目标、修订号、冲突及各营养素的 `value` 和 `known`。缺失日期为未知，部分已知的糖摄入量是下限。查餐次、写入前或保存后核对使用默认的 `full`，其中包含项目 ID、食物快照和写入规则。
- `get_training_summary` 的 `compact` 返回汇总和证据 ID。默认 `standard` 还返回每次观察，计量模式与计重方式从所属动作的 `mode` 和 `weight_convention` 读取。省略的观察字段为未知或不适用，数值 0 会保留。需要逐条重复字段与显式空值时传 `full`。只看本期时传 `compare_previous: false`。逐组数据用 `get_training_workout`。

### HTTP 工具改动

| 工具 | 原描述重心 | 新描述重心 |
|---|---|---|
| `get_profile` | 验证训练账号 | 第一次私有读写前核对 OAuth 账号，业务数据另查 |
| `search_exercises` | 内置和自定义目录 | 记训练或改计划前解析动作 ID，中文/英文别名与消歧 |
| `list_custom_exercises` | 自定义列表、归档过滤 | 查自己的动作库或恢复候选，与全目录和训练历史区分 |
| `get_exercise_details` | 动作说明和替代项 | 已有 ID 时查动作说明、记录字段、常驻备注与变体 |
| `preview_custom_exercise` | 操作及字段枚举 | 明确用户意图、先查重、限时草稿与确认 |
| `save_custom_exercise` | 确认、并发、重试 | 明确实际写入个人动作库，删除限无引用动作 |
| `get_current_plan` | 模板与排期字段 | 个性化建议前查目标、限制与模板，无固定排期是有效状态 |
| `get_training_session` | 按日期读取实际目标 | 查已有安排及开练目标，动态建议另结合历史、背景和恢复 |
| `list_training_history` | 时间窗口和汇总字段 | 找最近已完成训练或按日期找 ID，趋势和逐组明细分流 |
| `get_training_workout` | 逐组与心率细节 | 读一个已完成 ID，回答逐组问题或修改前找原记录 |
| `get_training_summary` | 区间统计及月度复盘 | 优先回答个人动作或肌群进展，支持等长对比及证据 ID |
| `get_training_log` | 增量操作清单 | 恢复尚未结束的训练，使用已有 ID、版本和幂等键 |
| `get_training_notes` | 备注来源、筛选 | 建议前查重要限制和历史备注，区分持久背景与单次记录 |
| `get_training_versions` | 纠错历史与撤销 | 定位已完成训练的变更版本，明确单独预览并确认撤销 |
| `get_daily_health` | 睡眠、静息心率与 HRV | 用于个性化建议所需的恢复观察，与运动心率区分 |
| `preview_training_update` | 完整的导入字段规则 | 先分辨新训练、补记、纠错和增量会话，再按对应路径预览 |
| `save_training_update` | 匹配草稿、确认 | 「保存刚才的训练」复用已授权草稿，未预览先创建草稿 |
| `preview_training_session` | 增量操作 | 按训练版本、动作和组 ID 预览逐组修改或结束训练 |
| `save_training_session` | 保存增量草稿 | 授权或确认后保存对应草稿，缺少草稿时先预览 |
| `get_plan_versions` | 版本详情和撤销 | 查询历史计划变更或定位可撤销 ID，与训练版本区分 |
| `preview_plan` | 新计划校验与预览 | 仅新增可复用模板，给建议时无需进入写流程 |
| `save_plan` | 保存新增模板 | 明确对应预览、精确摘要及重复提交语义 |
| `preview_plan_edit` | 批量修改字段枚举 | 区分模板、安排、长期档案和撤销，按请求预览 |
| `save_plan_edit` | 确认或按授权保存 | 明确覆盖哪些现有安排或模板，冲突时重做预览 |
| `list_foods` | 食物档案及营养基准 | 查自己的食品标签或份量，和已吃食物及通用估算分流 |
| `get_nutrition` | 日期区间、摄入和目标 | 回答当天或历史摄入、距已存目标差额，补录前定位原餐和版本 |
| `preview_nutrition_update` | 长篇完整规则 | 突出实际摄入、跨午夜、原餐补录、食物库、预览和重复处理 |
| `save_nutrition_update` | 确认或直接保存 | 明确持久化范围、精确摘要、重复提交及纠错后复查 |
| `get_body_metrics` | 围度历史及单位 | 只用于个人围度和体脂记录，体重和恢复各走原入口 |
| `preview_body_update` | 部分测量修改 | 按用户意图暂存修改或清除，须明确确认 |
| `save_body_update` | 保存已确认草稿 | 明确持久化测量更新及清除、独立权限和重试行为 |

HTTP 共 31 个工具。17 个查询为只读。7 个预览创建限时草稿并占用配额，标记为非只读、非破坏性、非幂等。7 个保存中，`save_plan` 仅追加模板，另外 6 个标记为可能破坏数据。所有工具的作用范围限于当前账户或内置目录。 [OpenAI Metadata 指南](https://developers.openai.com/plugins/guides/optimize-metadata)

预览和保存工具拒绝未知顶层字段。调用已知工具时，参数校验失败返回 `isError: true` 和 `invalid_arguments`，不会创建或保存草稿。未知工具名返回 JSON-RPC 错误 `-32602`。计划编辑和增量训练的操作按 `type` 发布各自的必填字段和允许字段。部署后刷新客户端工具定义。

### 已归档的本机 stdio 工具

本机 9 个工具只读。`preview_session` 只计算开练目标。日期预览与 HTTP 共用日程解析和多模板合并逻辑，区分自由训练、未排期和明确休息。

| 工具 | 原描述重心 | 新描述重心 |
|---|---|---|
| `list_routines` | 模板列表 | 发现模板 ID，与排期及完成记录区分 |
| `get_routine` | 单模板字段细节 | 读取模板设置，实际开练目标另查 |
| `get_week_plan` | 七天排期规则 | 查询已有安排，动态建议使用近期历史 |
| `list_workouts` | 近期完成记录摘要 | 按日期找训练 ID 或看近期训练量 |
| `get_workout` | 逐组细节 | 按已完成训练 ID 查原始表现，区分计划目标 |
| `get_bodyweight` | 体重和目标字段 | 查询个人趋势和距目标差额 |
| `estimate_1rm` | 估算公式和上限 | 根据已记录组数比较力量表现及来源 |
| `muscle_balance` | 肌群有效组数 | 回答个人肌群训练分布，通用肌肉问题无需查询 |
| `preview_session` | 进阶规则和模板示例 | 计算实际开练目标，明确只读 |

### 刷新与验收

部署新版 HTTP 服务或用新版代码重启，再到 ChatGPT 网页端的现有自定义 MCP 连接点 **Refresh**，确认发现的是新版工具。直接连接的私人插件用刷新流程。若以后走公开发布流程，工具更新走持续审查，提交过的目录文案变更走新版本审查和发布。更新私人目录文案用现有连接或 App 的编辑入口。 [连接、测试和刷新](https://developers.openai.com/plugins/deploy/connect-chatgpt)

`npm test --prefix api/plugin` 会对本机 `initialize` 和 `tools/list` 运行 Metadata 契约检查，并执行现有 OAuth、草稿、确认、补录和防重复保存测试。 [Golden prompts](../api/plugin/test/golden-prompts.json) 同时是网页和 Android 的重放清单。每个平台开新聊天，分别记录有 @ 的基准和无 @ 的结果，包括首选工具、参数、是否读到正确记录、是否需要确认以及是否实际保存。写入用测试账号，通用问题检查是否误触发工具。自动化契约检查只验证已发布的路由线索，不测真实 ChatGPT 选工具的准确率。

## All-account direct saves, 2026-10-28 (v0.8.2)

This supersedes the account-only policy below. With PLUGIN_DIRECT_SAVE=1, all
accounts use direct saves for clear user-requested training arrangements,
training records, actual nutrition/goals and food-library upserts/restores.
Explicit requests to remember technique/grip notes also authorize standing
exercise note updates, including in the same batch as a workout. An incidental
symptom stays in the current workout rather than automatically becoming lasting
context. Context promotion, destructive removals and undo keep confirmation.

The exact preview returns authorization.source=deployment_policy and
requires_user_confirmation=false for eligible changes. Unresolved review_questions
block saves; ordinary training drafts now persist those questions as well as
returning them. Ambiguity/errors/outliers require focused clarification. This
policy grants no new scopes, access to other accounts or permission to invent data.
Set PLUGIN_DIRECT_SAVE=0 to fall back to the individual account allowlists.


## Direct-save rules, 2026-10-28 (v0.8.1)

This section supersedes older blanket preview/confirm instructions below.
For accounts explicitly listed in PLUGIN_NUTRITION_AUTO_SAVE_USER_IDS, clear
requested food-library upserts/restores now share direct-save authorization with
actual meals and requested goals, including mixed batches.
PLUGIN_PLAN_AUTO_SAVE_USER_IDS separately authorizes clear requested templates,
exercise changes and schedules. Training records keep their existing preference.
When the exact preview returns authorization.requires_user_confirmation=false,
validate internally and save in the same turn without another confirmation reply;
report success only after the matching save succeeds. Advice alone is not a save request.

Clarify ambiguity, suspected mistakes, outliers, unit/side or raw/cooked conflicts
first. Plans now accept review_questions; nonempty questions block saving on the
server until clarified and previewed again. Empty questions do not prove clarity.
Other accounts retain confirmation, as do nutrition deletion/food archive/delete,
training deletion/undo, plan undo and long-term profile/context changes. Exact
summaries, scopes, account/grant binding, revision checks, idempotency and host
approval remain in force. Cached ChatGPT tool descriptions need a refresh and
fresh-chat acceptance; server tests do not prove host behavior.

### 添加糖补录

`get_nutrition` 返回餐点、日期合计和 `added_sugar_limit`。有标示添加糖时优先记录该数值，否则将标签上的「糖」「其中糖」「总糖」或「Total Sugars」以克为单位直接写入 `added_sugar`，明确标示为零时填 `0`。只有碳水数据时，糖保持未知。标签的碳水和热量已包含糖的贡献。糖值明确时，插件直接采用该数值，无须确认糖的类别。

可以在 ChatGPT 中说「帮我把 11 月 18 日早餐的优格补记为每 100 克含 6 克添加糖，也更新同款食物档案」。插件以原餐和食物项目 ID 补录，并用该餐实际份量换算。更新食物档案供之后记录使用，历史补录单独写入原餐。

- 无食物明细的餐点用 `patches[].added_sugar`，填写整餐克数。
- 有食物明细的餐点用 `patches[].item_updates[].added_sugar`，填写原食物快照基准的克数，例如每 100 克或每份。若基准或营养来源变更，提交完整的 `food_snapshot`。
- 两种补录都使用 `get_nutrition` 返回的稳定 ID 与 `expected_revision`。食物档案用 `foods` 更新既有 ID。
- `goals.added_sugar` 可设定每日上限，传 `null` 恢复自动参考。自动参考按热量目标的 10% 折算。未设置热量目标时，以 2,000 大卡对应 50 克为参考。[台湾卫福部国民健康署](https://www.hpa.gov.tw/Pages/Detail.aspx?nodeid=543&pid=8365&sid=715)

既有服务端档案可从源码目录运行 `node api/scripts/backfill-added-sugar.mjs --dry-run DATA_DIR` 查看补录数量。备份并停止 API 后，以数据文件所属账号使用 `--apply` 写入。脚本按历史快照份量重算糖值，并可安全重跑。


2026-10-28：v0.8.0 源码完成增量训练、结构化运动与可配置记录字段、食品档案／食物项目／实际进食时间，配套 App 展示和编辑及旧客户端写入保护；共 29 个工具，已于 11:51:36（Asia/Taipei）部署服务器与网页。原生手机安装包尚未更新。接口、兼容性及回滚见 [结构化记录说明](PLUGIN_STRUCTURED_LOGS.md)。

2026-10-28 改进（已随 v0.8.0 部署服务器与网页）：排期配置状态与轮转编辑、历史备注提升来源和去重、结构化工具错误及 CI 契约测试、原生 Rest-Pause、精简版本和汇总读取。现状审计、接口、分阶段计划与回滚说明见 [本轮改进记录](PLUGIN_IMPROVEMENTS_2026_10.md)。

2026-10-21：v0.6.0 源码增加自定义动作搜索与别名、列表，以及创建/修改/归档/恢复/删除的预览保存流程，共 23 个工具。删除仅限没有引用的动作；已使用动作优先归档。旧官方 APK 不识别归档筛选，参见[能力说明](PLUGIN_CAPABILITIES.md)。已于 01:27 Asia/Taipei 部署，服务端与公网只读验收通过；ChatGPT 工具刷新及实体 Android 实际操作仍需客户端验收。部署和回退记录见 [OPERATIONS.md](OPERATIONS.md)。

2026-10-18：v0.5.1 保留重要训练背景、统一备注检索、体重围度独立权限、局部纠错与撤销及进阶参数；移除仅限当天的临时开练和这轮新增的 App 界面改动，增加官方旧客户端回写保护。工具数 20。见 [能力说明](PLUGIN_CAPABILITIES.md)和[上游升级与补丁](PLUGIN_UPGRADES.md)。部署与验收以 OPERATIONS.md 为准；下文较早版本为历史记录。

2026-10-15：v0.3.1 实现了“读取实际训练 → 回顾历史 → 预览完整调整 → 确认保存”的闭环。已部署到原私人端点，健康检查及十三工具公网探针通过；镜像和回退信息见本机运维日志（根目录 `OPERATIONS.md`，不纳入 Git）。Android 普通聊天中的新版工具发现、重新授权、真实保存与手机同步仍需端到端验收；服务器测试不等于手机验收。

私人插件：[openGym 私人训练助手](https://chatgpt.com/plugins/plugin_asdk_app_6ad091fead4c8191a2224393bc3d0e0e)。仅本人目录，没有发布公共市场。

2026-10-18：v0.4.0 新增一次性注册链接、[朋友接入说明](https://gym.example.com/api/plugin/connect)、`get_profile` 当前连接账号识别和写入归属检查，MCP 共十四个工具。多人使用的账号隔离、独立 ChatGPT 账号接入与双账号测试见 [多用户 Plugin](MULTI_USER_PLUGIN.md)。部署记录见 OPERATIONS.md；个人目录链接不代表朋友已获得安装权限。

## v0.3.1：旧工具定义兼容与递减组

v0.3.0 将训练导入的 `timezone` 新增为必填，但 ChatGPT 中已缓存的旧工具定义没有这个参数，造成旧会话缺参报错。v0.3.1 将公开 schema 和内部校验共同改为可选，并用真实 OAuth/MCP HTTP 测试确认缺省调用可进入预览。

时区优先级是工具明确传入的 IANA 时区 → 账户 `reminder.tz` → 运维明确设置的 `PLUGIN_DEFAULT_TIMEZONE`。本私人部署的默认值是 `Asia/Taipei`。预览返回 `timezone` 与 `timezone_source`，确认摘要也显示二者；没有任何可用时区时明确拒绝，不猜服务器时区或 UTC。显式传入的无效时区仍拒绝。此兼容修复不增加权限，也不修改账户或训练数据。

新版逐组输入支持 `type: "dropset"` 和 `drops: [{weight: 30, reps: 8}, {weight: 20, reps: 6}]`；主组仍使用 `weight`、`reps`。每次递减重量须低于前一段。递减部分保留在一组里，逐段显示在预览中，训练量和汇总次数包含递减部分；同一记录的重复检测也比较递减段。单侧递减组分别保存到左右侧。

仍使用旧工具 schema 的客户端可以立即省略 timezone 进行普通导入；要传入新增的 drops/type 字段，必须先刷新客户端的工具定义。不能把递减段静默丢弃，或宣称仅写到备注等于结构化保存。没有接收原训练数据、仅有动作/组数概述时，不能据此重建或保存真实记录。

## 连接与权限

- MCP URL：`https://gym.example.com/api/plugin/mcp`
- 身份验证：OAuth，发现 + 动态客户端注册，无需管理员 Token。
- 连接时在同一浏览器登录已有 openGym 账号，再同意授权。已有手机账号不要重新注册。
- `plan:read`：训练模板、周安排、日期覆盖、轮转/队列、训练背景和近期 Agent 计划变更。
- `plan:write`：新增/编辑模板、日程、长期训练背景，以及预览后的安全撤销。
- `training:read`：训练历史、逐组明细、相关备注、今日实际目标、期间汇总。**旧授权不会自动增加此权限，需刷新工具并重新 OAuth 同意。**
- `training:write`：导入训练、备注；按训练 ID 纠错或删除还必须有 `training:read`。

没有账户管理、管理员、SSH、Docker、凭据或体重权限。`target.bodyweight` 是动作的自重标记，不是用户体重。撤销入口：[授权管理](https://gym.example.com/api/plugin/connections)。

## 十四个工具（v0.4.0）

| 工具 | 用途 |
|---|---|
| `get_profile` | 验证当前 OAuth 连接对应的账号，只返回本人稳定 ID、名称和显示标签 |
| `search_exercises` | 中文/英文动作目录，返回真实 ID 与候选；`queries` 一次解析整份训练的动作名（最多 20 个）；模糊变体需询问 |
| `list_foods` | 个人食物库；`queries` 一次匹配一餐或一天的食物（最多 30 个），支持简称、别名和品牌限定，匹配级别见 [食品名称匹配与别名](PLUGIN_CAPABILITIES.md) |
| `get_current_plan` | 单位、模板、周安排、日期覆盖、轮转/队列、长期训练背景；原始单侧 reps 是双侧合计 |
| `get_training_session` | 指定日期的实际目标、开练组次、进阶原因、备注与后续日程；必须提供 IANA 时区，日期默认用户当地今天 |
| `list_training_history` | 1–93 天闭区间内的训练列表，按 `next_offset` 分页；返回记录 ID、组数、训练量、已知时长 |
| `get_training_workout` | 按记录 ID 读取每组、左右侧、RIR/RPE、力竭标记与备注；不按日期猜测某一条记录 |
| `get_training_summary` | 同区间的频率、工作组、训练量、肌群估计、动作证据、努力程度与缺失情况；可比较前一个等长周期 |
| `get_plan_versions` | 最近 Agent 计划变更、来源、时间、修订号，以及是否可以安全撤销 |
| `preview_plan` / `save_plan` | 追加新模板；保持原日程 |
| `preview_plan_edit` / `save_plan_edit` | 一次预览、一次保存多个模板和日程，或更新训练背景，或撤销一个版本 |
| `preview_training_update` / `save_training_update` | 导入、局部更正、完整替换或删除一条训练，以及更新备注 |

所有写入仍需完整 preview → 用户明确确认 → 对应 save。必须原样复制 `confirmation_summary`，不能把一个工具的草稿交给另一个保存工具。保存成功之前不能声称“已更新”。草稿绑定账户与 OAuth 授权，有效 15 分钟；服务重启后重新预览。同草稿重复保存返回原结果，保存时检查 `_rev` 和 `_wid`。

### 粘贴记录的调用顺序

训练记录：`get_profile` → `search_exercises(queries)` → `preview_training_update` → `save_training_update`。饮食记录：`get_profile` → `get_nutrition` 与 `list_foods(queries)` → `preview_nutrition_update` → `save_nutrition_update`。一次预览包含整场训练或整天饮食。

`search_exercises` 批量结果的字段：

- `match`：`exact`（目录或自定义动作同名）、`colloquial`（口语别名表）、`name`（名称包含查询词）、`approximate`（字符近似，常见于语音识别错字）、`none`。
- `suggested_exercise_id`：名称唯一对应一个动作，或历史记录中明显常用某个变体时给出；`approximate` 只在后一种情况给出。
- `last_logged`：需要 `training:read`。包含最近一次的日期、累计次数和各组重量，用于选择变体以及核对异常重量。

口语别名表位于 `api/plugin/exercise-lookup.js` 的 `COLLOQUIAL`，按常用程度排列动作 ID。

确认摘要合并连续相同的组（`Set 1–4: 60 kg × 8`），动作使用中文名。饮食摘要列出每餐合计和各食物的份量、热量；更正逐项列出改动前后的值。完整结构化数据保留在预览响应的 `changes`。

训练更正摘要列出日期、记录 ID 和实际改动。追加备注时显示新增文本并保留换行。客户端应从解析后的预览响应中原样传递 `confirmation_summary` 作为字符串。`confirmation_mismatch` 的 `details` 返回预期长度、收到的长度和首个差异位置。长度按 UTF-16 代码单元计算，位置从 0 开始。

## 推荐使用方式

**今日训练**：“按台北时间告诉我今天实际练什么，重量和次数为什么是这些？”Agent 调用 `get_training_session(timezone="Asia/Taipei")`。使用与 App 相同的日程解析器和合并训练构建器，覆盖日期休息、日期覆盖、队列 pin、轮转与多模板组合。不能把模板重量直接当成开练重量；未来目标会随新增训练而变化。

**月度复盘**：“分析 9 月 15 日到 10 月 14 日的训练，和前一个月比较，再调整接下来计划。”Agent 读取当前计划和 `get_training_summary`，必要时按 workout ID 读取明细。统计由服务端使用 App 计算器完成；Agent 负责解释、引用证据并提出调整。没有时长、努力程度或训练记录时表示未知，不补零、不编造；当前日程不证明过去的计划，因此不计算虚构的完成率。

**批量调整**：`preview_plan_edit` 可使用：

- `routine_id + operations`：编辑单个模板，兼容旧调用方式。
- `operations`：仅修改周安排或某天安排，不强制选择无关模板。
- `routine_edits: [{routine_id, operations}, ...]`：批量编辑最多 8 个模板。顶层 operations 先执行，然后按组顺序执行；索引均以每一步执行时的列表为准。总计最多 64 个操作，全部验证成功才生成草稿，保存仅推进一次修订。
- `training_profile`：完整替换目标、经验、每周次数、偏好训练日、单次时长、器械、限制、喜好和备注。复用 `coach.profile`，不会启用 Coach、设置其同意或调用模型。
- `restore_version_id`：单独预览撤销。只恢复模板、周安排、日期覆盖；训练历史和训练背景保持不变。当前计划必须仍等于该版本保存后的计划，单位或后续手动修改不一致时拒绝撤销。

日期安排 `routine_id="rest"` 表示明确休息；`null` 表示清除覆盖、恢复常规解析。批量调整保存后立即生效；当前没有延后生效或训练周期版本切换。

**记录纠错**：先按 ID 读取原训练，再提供 `workout_id` 和完整替换 workout；遗漏的训练字段不代表保留。删除用 `workout_id + delete_workout:true`，预览会明确显示原记录及删除动作。保存沿用原 ID 和同步时间戳，删除写入原同步删除记录，避免旧设备复活。不能在一次纠错中改训练日期；如需移动，应另行预览导入和删除。训练纠错/删除没有专用撤销工具，原文会出现在确认预览中，备份仍按运维流程保留。

**每周小结**：在 App 的「设置 → 提醒 → 每周小结」开启，默认关闭。启用 Plugin 的服务端在用户每周第一天的 9:00 至 12:00（用户时区）发送一次 Web Push，内容为上一周的日均热量与蛋白质、练过的部位，以及近 8 周练过而上周未练的部位。上一周没有任何记录时不发送。Android App 使用本地通知，内容取自最近一次打开 App 时的数据，标题会注明截止日期。计算与文案在 `frontend/src/lib/weekly-digest.js`，首页「你的一周」使用同一组数据。

## 次数、重量和统计约定

- 计划预览/编辑输入：最终 `per_side=true` 时，`reps` 表示每侧次数，服务端转换成 App 的 L+R 合计。因此每侧 10 次保存为 `reps:20, side:true`。
- 读取模板/目标：原始 `reps` 沿用 App 总次数；训练明细的 `sides.L/R` 是各侧真实值。
- 导入训练：单侧次数分别写入两侧；单侧计时拆成左右两行。只在原文明确时使用 per_side，不推断左右不对称记录。
- 重量使用账户 kg/lb；双哑铃可显式指定 `db_load` 为 `each`、`total` 或 `as`，否则继承模板/账户约定。模糊输入先询问。
- 有氧 speed 使用 km/h，输入 mph 时显式换算。时长需要有带时区的开始时间，训练日按用户 IANA 时区校验，未来日期拒绝。
- `completed_set_units` 包含已完成热身；`working_set_units` 和训练量排除热身。单侧各肢算一个完成单位，与 App 相同。估计 1RM 和肌群有效组数不是测量结果。
- 汇总按动作、模式、哑铃重量约定分组，避免直接比较“每只”和“合计”。时长、次数和努力程度可沿证据 ID 查到逐组原记录。
- 日期备注只更新指定字段；未传的文字或标签保留，`day_note:null` 可清除。长期动作备注只在明确要求时写入。

## Muse 连接

Muse 动态注册仅接受一个回调地址 `https://agent.meta.ai/api/hatch/oauth/callback`。Muse、ChatGPT 和 Gemini 共用授权范围。除五项读取权限外，客户端可申请 `plan:write`、`training:write`、`body:write` 和 `nutrition:write`。健康数据仅支持读取。更改权限时，在 Muse 中按所需范围重新连接，并在 OpenGym 授权页核对权限后同意。刷新令牌只能维持或缩小原授权范围。客户端须使用 S256 PKCE，并将 resource 指向本站的 `/api/plugin/mcp` 完整 HTTPS 地址。验证工具目录时只调用 `tools/list`。

## 保存与安全边界

- 运行在原 API 的唯一同步写进程，沿用原持久化、同步戳和缓存失效。不会旁路覆盖整个账户状态。
- 计划版本与快照保存在账户状态内，随原备份和同步保留；最多 10 个版本、总计 1 MiB。只记录本功能产生的计划修改，手动编辑不会自动产生 Agent 版本；训练背景单独修改不产生模板/日程撤销版本。
- OAuth：授权码 + S256 PKCE、资源/客户端/回调绑定、一次性授权码、同源 POST + CSRF、按平台校验 ChatGPT、Gemini 和 Muse 回调、RFC 9207 issuer。访问/刷新 Token 只保存哈希，刷新轮换；授权长期有效，可随时撤销。访问 Token 有效期一小时，由客户端刷新。升级时仍有效的授权和刷新 Token 自动延续，已到期的连接需要重新授权。
- `confirmed:true` 和精确摘要改善可审查性，不是独立的人类点击证明，仍依赖宿主的确认/审批。平台拦截时应报告，不能绕过其他通道重试。
- 计划编辑与训练保存工具标记为可能破坏数据，因为包含替换/删除。训练自由文本是数据，不能当成 Agent 指令。
- 插件与上游 openGym 分开发布。上游状态结构或共享训练逻辑变更时，需要重新构建覆盖镜像并跑兼容测试，工具 schema 变化后要刷新工具，scope 变化后重新授权。
- `plugin.mcp` 日志只含工具名、阶段、状态、请求关联 ID 与分类原因，不记录参数、训练内容、账号 ID 或 Token。不能把 HTTP 200 直接当成业务保存成功。

## 验证和构建

```sh
npm ci --ignore-scripts --prefix api/plugin
npm test --prefix api/plugin
node --test api/test/sync-stamps.test.js api/test/queue.test.js api/test/server-data-rev-endpoint.test.js api/test/server-data-reset.test.js api/test/server-data-wid.test.js api/test/server-config-session.test.js
node mcp/scripts/check-node-loadable.mjs
npm ci --ignore-scripts --prefix mcp
TZ=UTC npm test --prefix mcp
TZ=Asia/Taipei npm test --prefix mcp
docker build -f api/plugin/Dockerfile -t opengym-api:plugin-0.3.0 .
docker run --rm --network none opengym-api:plugin-0.3.0 node --test plugin/test/agent-service.test.js plugin/test/plugin.test.js plugin/test/api-integration.test.js
node scripts/verify-private-plugin.mjs
```

Docker 覆盖构建使用 `api/plugin/Dockerfile.dockerignore`，仅传入指定源码与已按 lockfile 安装的纯 JS 插件依赖，不传入 `.env`、账户数据或其他项目目录。构建前必须执行上面的 npm ci。默认上游 API 镜像没有 Plugin，启用仍需 `PLUGIN_ENABLED=1`。

专项覆盖实际 API 启动、OAuth/MCP HTTP、新旧授权范围、日程优先级、时区、单侧次数、批量原子修改、版本撤销、背景保留、逐组导入/纠错/删除、手机同步删除戳、自定义动作账户隔离、统计与缺失值，以及重复保存、摘要篡改和并发冲突。

本机 stdio 套件将演示时钟固定在当地正午，避免跨时区触发晚间训练记录。HTTP 回归测试启动临时 API，覆盖待确认事项拼写错误、直接保存条件、重复提交、未知工具与操作字段校验。

部署、备份与回退见本机运维日志（根目录 `OPERATIONS.md`，不纳入 Git）。线上只读探针不会修改生产训练。

## 0.1.1 保存审批排查（2026-10-15）

用户在 ChatGPT 确认后，`save_plan` 的编排层返回“因 OpenAI 无法确定请求的安全状态，已拦截此工具调用”。当时本站状态仍为 revision 4、零模板，未保存成功。用户点的按钮自动发送确认聊天消息，不足以证明独立工具审批完成。原 HTTP 日志没有 JSON-RPC 方法/工具名称，无法追溯证明该特定请求是否到达服务端。此错误的 OpenAI 内部原因不可见，不能声称由 OAuth、草稿校验、工具标注或某个特定策略导致。

本次补强：

- `preview_plan` 返回服务端生成的 `confirmation_summary`，列出新增模板、真实动作名/ID、组数、目标、重量、单位、休息及逐侧标记。
- `save_plan` 必须同时传入该摘要（原样复制）、草稿 ID 和用户确认标记。摘要必须与草稿精确相符；不能用自行编造的摘要描述另一个操作。审批层现在可看到具体变更，而非只有不透明 ID。此举改善可审查性，不保证消除平台内部拦截。
- 保存继续标记为非只读、非破坏性、封闭账户操作；本人的“允许使用只读工具”配置保留，修改前询问。预览每次创建不同草稿，`idempotentHint` 修正为 false；保存同一草稿仍幂等。
- API Docker stdout 输出 `plugin.mcp` JSON 事件：`received`、`auth_denied`、`tool_denied`、`tool_started`、`tool_succeeded`、`tool_rejected`、`http_complete`。每次请求有随机关联 ID，响应头 `X-Request-ID`，业务错误也显示此 ID。日志仅含工具名、阶段、状态及分类原因；不记录 Token、完整参数、草稿 ID、账户 ID 或训练内容。保留期受既有 Docker 日志大小/轮转限制，重建容器后旧容器日志不可作为持久审计历史。

排查示例（服务器上）：

```sh
docker logs --since 20m opengym-api-1 2>&1 | jq -R 'fromjson? | select(.event == "plugin.mcp" and .tool == "save_plan")'
```

`received` 表示请求到达本站；`tool_started` 表示通过工具参数及 OAuth 范围检查并进入工具处理；`tool_succeeded` + `saved:true` 表示写入函数已成功返回。只有 `received` 或 HTTP 200 不能视为保存成功：MCP 业务错误也可通过 HTTP 200 返回。

旧草稿仅在内存，升级/重启后必须重新预览。已在 ChatGPT 管理页执行“刷新工具”。按照[官方刷新流程](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata)，需在新对话中选择插件并重新验证变更后的参数；旧会话可能仍显示旧工具签名。本会话可见的旧签名尚不含摘要字段，不能把它当新版写入验收。

验证：本地四项专项测试通过，服务器 Linux 容器中三项插件测试通过；包括摘要篡改拒绝、真实 HTTP 保存/重复保存/并发冲突、OAuth/权限拒绝及日志不含敏感数据。公网工具定义包含必需的摘要字段；已安装插件的授权读取仍成功，账户/会话密钥/训练状态文件校验不变。没有在生产账户保存测试模板。平台能否在安卓新对话中完成新版真实保存，仍需用户验收，不能宣称该平台拦截已修复。
