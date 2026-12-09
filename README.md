# 场边比赛技术台

技术台从本地二进制文件接收场边记录。它依照赛程、名单和事件顺序复核换人、进球与判罚。确认结束的比赛参加小组积分，未结束的比赛只显示技术记录。每到中场，两块场地先交**半场快报**（独立的 `PSHB` 证据），稍后才交**终场资料**（完整的 `PSLG` 比赛包）；两种记录可以任意先后到达、分别登记、各自保留出处。半场快报只展示已确认的半场比分，永不增加出场或积分；只有收在 `finish` 的终场包才有资格计入小组积分，且终场包自身的 `half` 事件单独核验全场结果与对应半场，系统不会把手头快报默认当作它的前段。所有示例均为合成；本项目不连接真实赛场、报名系统或比分平台。

## 启动

使用 Node.js 22.15 或较新 22.x，安装锁定依赖后执行 `npm test`，或者执行 `npm run build && npm run acceptance`。验收会生成本地比赛文件，演示坏包隔离、比赛归档、成绩复查、查询换人，以及两块场地的半场快报先行、终场倒置到达、快报重转与终场重发只登记一次。程序是离线命令行工具。

## 日常工作

- `npm start -- pack MATCH-JSON BUNDLE` 将编辑记录转换为比赛包（JSON 顶层带 `kind:"bulletin"` 等快报标记时转换为半场快报包），`pack-bulletin BULLETIN-JSON BUNDLE` 显式生成快报；`inspect BUNDLE` 显示解析后的事件，自动区分 `PSLG` 比赛包与 `PSHB` 快报。
- `npm start -- archive SCHEDULE ARCHIVE [BUNDLE...]` 检查场地登记和全部来件后合并原始证据。完全相同的场边档案可重发（快报再次转交、终场重发都只登记一次并计入重复次数），同一设备序号的不同内容或同一比赛的两份不同档案需人工处理；快报与终场是两类证据，可同场共存且顺序不限。检查不通过时原输出不被替换，先前归档的有效快报仍可查询。
- `npm start -- inventory ARCHIVE` 复核已归档比赛、来源类型（`match`/`bulletin`）、来源大小和重复次数。
- `npm start -- review ARCHIVE REPORT` 产生可复算的 JSON，`check ARCHIVE REPORT` 核对历史报表与源材料，发现不同返回退出码 2。
- `npm start -- group ARCHIVE GROUP` 查询小组积分、比赛状态和比分来源。已完赛按胜三分、平一分、负零分排列，依次比较积分、净胜球、进球。相同数值按球队编号稳定展示。输出中的 `halfBoard`/`bulletins` 给出已确认半场比分及其出处：`bulletin` 为半场快报，`final` 为终场包自身核验的半场，`log` 为普通进行中记录；`agreement` 标出快报与终场半场是否一致。`qualify ARCHIVE GROUP SLOTS` 只在排定比赛均结束时给出确定晋级人选，晋级边界同分时列出待决队。
- `npm start -- bulletin ARCHIVE [GROUP|MATCH]`（别名 `flash`、`halftime`、`half`、`half-score`）回看半场快报：不带范围列出全部场地的半场板，给小组编号时按组过滤，给比赛编号时查单场；只有终场文件送到时也能从终场包读出半场比分。
- `npm start -- timeline ARCHIVE MATCH FIRST LAST` 按包含起止序号的范围回看，`score-at ARCHIVE MATCH SECOND` 查询某秒内行动结束后的比分。相同时钟秒按事件顺序记录。
- `npm start -- players ARCHIVE MATCH` 查看换人和红黄牌影响下的个人在场时间，`bench ARCHIVE TEAM` 查看换人出处，`discipline ARCHIVE [GROUP]` 汇总已完赛的处罚，`lead ARCHIVE MATCH` 查询领先时间，`team ARCHIVE TEAM` 查询积分证据和赛程。
- `npm start -- compare BEFORE-ARCHIVE AFTER-ARCHIVE` 比较同一参赛范围两次检查的名次、比分变化与原始来源。

## 资料契约

赛程 JSON 的 `teams` 每项有 `id`、`group`、`name`、`sheet`。名单项包含运动员编号 `id`、球衣号 `jersey`、名字 `name`、资格标识 `eligible`。一场比赛有 `id`、`home`、`away`、独立登记号 `recorder`、半场时长 `half`、比赛时间上限 `maximum`、换人上限 `substitutions`、两队首发球衣号数组 `selections`。比赛组别取自球队。相同赛程中每两支队只安排一次交锋。

单场编辑记录声明 `match`、`recorder`、`serial` 及按写入顺序排列的 `actions`。每项有 `kind`、`second` 和可选的 `sequence`。阶段动作为 `start`、`half`、`resume`、`finish`。开场在零时刻，休息采用停止的比赛时钟，进球按当前有效球员确认，乌龙计入对方；换入者必须有资格且未曾上场。已被红牌或同场两黄罚下的球员不能参与后续动作。具体字段可参考 `examples/sample.ts`。

单场包与证据合档分别带有版本、小端长度、内部条目范围和内容摘要。非法字段、截断、额外尾部、声明冲突均有独立报错。摘要供离线发现不一致，在信任的本地环境使用。已知设备许可取自另行准备的赛程资料。

半场快报使用独立的 `PSHB` 包：魔数 `PSHB`、版本 `1.0`、小端正文长度、与单场包相同的 `match`/`recorder`/`serial` 头、`u16` 动作计数和长度前缀动作记录，末尾附正文 SHA-256 摘要。其动作流复用同一套事件与规则复核，但必须从 `start` 连续写到 `half` 并收在半场哨（`half.second` 不得早于赛程 `half`），由此复算确认的半场比分。快报与 `PSLG` 终场包按文档类别分别登记：同一 `recorder:serial` 在两类文档中互不冲突；同类内完全相同的字节重发计为重复，同序号不同内容或同一场两份不同快报报 `conflict`。归档审计同时接收两类成员且与命令行顺序无关；快报只进入 `coverage.half` 与半场板，绝不进入 `standings`、出场数或晋级判定。终场 `PSLG` 必须自行走完 `start → half → resume → finish`，其 `halfScore` 即终场依据单独核验的对应半场；系统不把任何手头快报合并进终场，也不要求二者同源。两者半场比分不一致时半场板标 `agreement:"conflict"` 供人工处理；快报损坏、校验不符或时点违规会使该次归档失败且不替换既有档案，先前有效快报仍可由 `bulletin`/`group` 查询。场边重新交付完整终场资料时，相同证据只登记一次，已发快报的 `recorder`、`serial` 与摘要保持原始出处。
