"use strict";
/* Chinese is the source language. English is looked up by the Chinese text. */
const EN = {
  "日历 · AI Token Monitor": "Calendar · AI Token Monitor", "核对 · AI Token Monitor": "Audit · AI Token Monitor", "总览 · AI Token Monitor": "Overview · AI Token Monitor",
  "模型 · AI Token Monitor": "Models · AI Token Monitor", "价格 · AI Token Monitor": "Prices · AI Token Monitor", "项目 · AI Token Monitor": "Projects · AI Token Monitor",
  "来源 · AI Token Monitor": "Sources · AI Token Monitor", "趋势 · AI Token Monitor": "Trends · AI Token Monitor",
  "主要页面": "Main pages", "AI Token Monitor 首页": "AI Token Monitor home", "总览": "Overview", "趋势": "Trends", "日历": "Calendar", "模型": "Models", "项目": "Projects", "来源": "Sources", "价格": "Prices", "核对": "Audit",
  "切换语言 Switch language": "切换语言 Switch language", "外观": "Appearance", "跟随系统": "Match system", "浅色": "Light", "深色": "Dark",
  "正在连接": "Connecting", "等待首次采样": "Waiting for the first sample", "，": ", ",
  "数据只在这台电脑上。费用是按 API 价格折算的估值，不是账单。": "The data stays on this computer. Costs are estimates at API prices, not a bill.",
  "活动日历": "Activity calendar", "最近一年": "Last 12 months", "颜色越强，用得越多。点某一天看当天用在哪里。": "Stronger colour means more use. Select a day to see where it went.", "指标": "Measure",
  "用量 · tokens": "Usage · tokens", "费用 · USD（谷价）": "Cost · USD (off-peak)", "上个月": "Previous month", "下个月": "Next month",
  "周一": "Mon", "周二": "Tue", "周三": "Wed", "周四": "Thu", "周五": "Fri", "周六": "Sat", "周日": "Sun",
  "仅计有时间戳的记录。当天数据截至最近一次成功采样。": "Only records with a time are shown. Today runs up to the last sample.",
  "采样核对": "Sample audit", "比较两次成功采样": "Compare two samples",
  "从首次保存摘要开始核对。展开模型可查看逐文件的计入变化。退出计入表示该文件对模型的贡献消失，原因可能包括去重归属变化。": "Open a model to see what changed in each file. “No longer counted” means a file stopped adding to that model, for example because a repeated record is now counted elsewhere.",
  "起始采样": "First sample", "结束采样": "Second sample",
  "压缩核实要求同路径的 .jsonl 被 .jsonl.zst 替代，且解压后的完整内容摘要一致。其余变化按实际计入路径列出。": "A file counts as verified compression when a .jsonl was replaced by a .jsonl.zst at the same path and the unpacked content is identical.",
  "用量总览": "Usage overview", "用量时间线": "Usage timeline", "今天": "Today", "昨天": "Yesterday", "往前一段": "Earlier", "往后一段": "Later", "返回": "Back",
  "API 等值估价": "API cost estimate", "缓存占用量": "Cache share of usage", "最忙时段": "Busiest hour", "单位": "Unit", "用量": "Usage", "费用": "Cost", "图形": "Chart", "柱形": "Bars", "作息": "Rhythm",
  "逐段查看，左右键移动，回车展开": "Read the chart. Arrow keys move, Enter opens.", "缓存读取": "Cache reads", "其余": "Rest", "在图上拖动选一段，双指左右滑动看前后，捏合缩放": "Drag to select days, swipe sideways to move, pinch to zoom", "左右滑动看前后，双指缩放，长按再拖动选一段": "Swipe to move, pinch to zoom, hold and drag to select",
  "开始日期": "Start date", "结束日期": "End date", "用在哪里": "Where it went", "分类方式": "Group by", "工具": "Tools", "模型明细": "Model details", "这段时间没有记录。": "Nothing was logged in this period.",
  "预算": "Budget", "设置预算和提醒": "Set budget and alerts", "本月至今": "This month so far", "本月预计": "Month-end forecast", "累计": "All time", "缓存读取占了多少": "Share of cache reads", "费用（谷价）": "Cost (off-peak)",
  "来自哪些工具": "Which tools", "数据来源": "Data sources", "预算和提醒": "Budget and alerts", "每天预算（美元）": "Daily budget (USD)", "不设": "None", "每月预算（美元）": "Monthly budget (USD)",
  "用到 80% 和 100% 时发系统通知": "Notify me at 80% and 100%", "在菜单栏显示今天的用量": "Show today in the menu bar", "菜单栏显示": "Menu bar shows",
  "按 API 价格估算，不是订阅账单。DeepSeek 按谷价。": "Estimated at API prices, not your subscription bill. DeepSeek uses off-peak prices.", "取消": "Cancel", "保存": "Save",
  "按模型汇总": "By model", "搜索模型": "Search models", "例如 GPT 或 Claude": "For example GPT or Claude", "模型范围": "Models", "全部模型": "All models", "其他模型": "Other models", "排序": "Sort by",
  "总用量": "Total usage", "其余 tokens": "Other tokens", "API 总估价": "Estimated cost", "模型用量和费用表": "Usage and cost by model", "缓存读取费用": "Cache cost", "其余费用": "Other cost", "总估价": "Estimate", "口径": "Basis",
  "色条长短表示用量或费用大小，浅色是缓存读取，深色是其余。其余 tokens 含未缓存输入、缓存写入和输出。未定价项不计入费用。DeepSeek 区间是谷价到峰价。选「全部」时也包含没有时间的记录。": "Bar length shows usage or cost, split into cache reads and the rest. Other tokens are uncached input, cache writes and output. Unpriced usage adds no cost. DeepSeek ranges run from off-peak to peak. “All” also includes records without a time.",
  "模型价格": "Model prices", "每百万 tokens · USD": "USD per million tokens", "模型名称或代号": "Model name or id", "定价范围": "Pricing", "全部": "All", "已有费率": "Priced", "未定价": "Unpriced",
  "输入": "Input", "短时写入": "Short cache write", "长时写入": "Long cache write", "输出": "Output", "定价依据": "Basis", "费率与估算规则": "How costs are estimated",
  "用量按发生当天有效的价格计算。已公布的涨价单独列出生效日期，涨价前的用量不受影响。没有时间的记录按涨价前的价格。费用为 API 等值估算，未计入订阅、折扣、加速模式与工具费。": "Usage is priced with the rate of the day it happened. Announced changes are listed with their start date and do not affect earlier usage. Records without a time use the earlier price. Costs are API equivalents without subscriptions, discounts, fast modes or tool fees.",
  "只有总数、没有输入和输出明细的记录保留用量，标为无明细，不估算费用。模型名后缀 -low、-medium、-high 等是推理强度，不影响单价，按基础模型计价。认不出基础模型时保持未定价。": "Records with only a total keep their usage and get no cost. Suffixes such as -low, -medium and -high are reasoning effort and do not change the price. Unknown models stay unpriced.",
  "GPT 的短时和长时写入分别为 30 分钟和 12 小时。Codex 未区分时长时按短时写入估算。仅能确认是单次请求的 Codex 记录适用长上下文费率，其余按基础价。Claude 分别为 5 分钟和 1 小时。未列写入单价的模型按输入价估算写入。": "Short and long cache writes last 30 minutes and 12 hours for GPT, 5 minutes and 1 hour for Claude. Codex writes without a duration count as short. Long-context rates apply only to Codex records that are clearly a single request. Models without a write price use the input price.",
  "DeepSeek Flash 累计费用显示谷价至峰价，其他地方使用谷价。Free 和 Ultrafast 采用对应系列参考价。混元按 6.68 元人民币折合 1 美元。原有参考价沿用 2026 年 12 月 8 日费率。Claude、GPT、Gemini、DeepSeek 的单价于 2026 年 12 月 16 日按官方页面核对，链接见定价依据。": "All-time DeepSeek costs run from off-peak to peak, other places use off-peak. Free and Ultrafast use the price of their series. Hunyuan is converted at 6.68 CNY per USD. Older reference prices date from 8 December 2026. Claude, GPT, Gemini and DeepSeek prices were checked against the official pages on 16 December 2026.",
  "项目明细": "Project details", "按项目汇总": "By project", "搜索项目": "Search projects", "名称或路径": "Name or path", "最近使用": "Last used", "使用天数": "Days used", "项目用量和费用表": "Usage and cost by project", "走势": "Trend", "占比": "Share", "天数": "Days",
  "项目按会话开始时所在的文件夹区分，仓库里的子文件夹和工作树并入仓库。目前 Claude Code、Codex 和 Qoder CN 的日志写有文件夹，其他工具计入「未知项目」。文件夹名称只留在这台电脑上。": "A project is the folder in which a session started. Subfolders and worktrees belong to their repository. Claude Code, Codex and Qoder CN log this folder, other tools count as “Unknown project”. Folder names stay on this computer.",
  "各客户端累计用量": "All-time usage by tool", "客户端 / 模型": "Tool / model", "累计 tokens": "Total tokens",
  "点击客户端展开模型，再点模型查看趋势。Codex 包含当前及归档会话的 .jsonl 和 .jsonl.zst。OpenCode 包含会话校正。内部模型代号按原名展示，缺少费率的用量仅计入 tokens。": "Open a tool to see its models, then a model for its trend. Codex covers current and archived sessions. OpenCode includes session corrections. Internal model ids are shown as logged.",
  "Codex 会话日志": "Codex session logs", "按日志格式区分的累计用量": "All-time usage by log format", "未压缩日志累计用量": "Usage in plain logs", "压缩日志累计用量": "Usage in compressed logs", "来源覆盖情况": "Coverage",
  "每个日志文件读过一次后，计数会保存在本机历史里。客户端以后删除旧日志，累计也不会变少。历史里只有计数、模型、时间、消息编号和项目文件夹，没有对话内容。": "Once a log has been read, its counts stay in a local history. Totals do not shrink when a tool deletes old logs. The history holds counts, models, times, message ids and project folders, never conversation text.",
  "只统计当前用户可读取的本机用量记录，纯云端会话可能未计入。": "Only local records readable by this user are counted. Cloud-only sessions may be missing.",
  "趋势对比": "Trends", "用量与费用趋势": "Usage and cost", "分类": "Group", "查看": "Show", "添加对比": "Compare with", "选择要对比的": "Choose", "对比项": "Compared items", "缓存读取 · 实线": "Cache reads · solid", "其余 tokens · 虚线": "Other tokens · dashed", "图例": "Legend",
  "缓存读取与其余 tokens 用量趋势": "Usage of cache reads and other tokens", "API 估价 · USD": "API estimate · USD", "缓存读取与其余 tokens 的费用趋势": "Cost of cache reads and other tokens", "查看时点": "Point in time", "时段分布": "Time of day", "时段指标": "Measure",
  "和之前同样长的一段比 · USD（谷价）": "Compared with the period before · USD (off-peak)", "名称": "Name", "这段费用": "This period", "之前费用": "Before", "缓存读取差额": "Cache change", "其余费用差额": "Other change", "总差额": "Change",
  "另有 {0} tokens 没有时间，只计入累计。": " {0} more tokens have no time and count only towards the all-time total.", "所选时间里 {0} tokens 未定价。": " {0} tokens in this period are unpriced.", "净变化最大的模型 · tokens": "Largest net changes · tokens",
  "显示 {0} / {1} 个模型": "{0} of {1} models", "没有符合当前搜索或筛选条件的模型。": "No model matches.", "缓存占 {0}": "{0} cache", "含 {0} tokens 无明细，未计费用": "{0} tokens without details, not priced", "全部 {0} 个": "All {0}",
  "采样于 {0}": "Sampled {0}", "，新增 {0}": ", {0} new", "采样失败 · 自动重试": "Sampling failed · retrying", "上次尝试 {0}。": "Last attempt {0}. ", "下方显示上次成功采样的数据。": "Showing the last good sample.", "等待首次成功采样。": "Waiting for the first sample.",
  "自动监测中": "Live", "正在刷新": "Refreshing", "正在读取本机日志": "Reading local logs", "本机服务连接中断": "Local service unreachable", "下方显示上次成功采样的数据，连接恢复后会自动刷新。": "Showing the last good sample. It updates when the connection is back.", "正在重新连接本机服务。": "Reconnecting to the local service.",
  "{0} 个来源 · {1} 个模型及代号 · 合计 {2} tokens": "{0} tools · {1} models · {2} tokens in total", "{0} 个文件": "{0} files", "没有这个目录": "folder not found", "{0} 个日志文件": "{0} log files",
  "项目会话暂未检出非零 token 明细": "no token counts found in its sessions", "按会话和记录序号去重，暂无额外计数": "nothing beyond records already counted", "暂未检出独立的生成用量": "no usage of its own found",
  "它调用 Codex、Claude Code 等客户端，用量计入对应客户端，不重复计算。": "it runs Codex, Claude Code and others, so usage counts for those tools only.", "其中经 T3 Code 启动：": " Started through T3 Code: ", "已检测到，": "found, ", "暂不支持。它的本机记录只有 credits，没有真实 token 数": "not supported. Its local records hold credits, not tokens",
  "客户端已删除或改写 {0} 个日志文件，其中 {1} tokens 由本机历史保留": "{0} log files were deleted or rewritten by their tools. {1} tokens are kept from the local history", "已跳过 {0} 条无法读取的记录": "{0} unreadable records skipped", "有 {0} 个文件未能完整读取": "{0} files could not be read completely", "缺少 zstd，{0} 个压缩日志未计入": "zstd is missing, {0} compressed logs are not counted",
  "官方价格核对于 {0} · 用量覆盖 {1} · 未定价 {2} tokens": "Official prices checked {0} · {1} of usage priced · {2} tokens unpriced", "显示 {0} 项 · 色条按当前最高单价缩放。峰谷区间从低到高排列。点击定价依据查看来源。": "{0} rows · bars are scaled to the highest price shown. Ranges run from off-peak to peak. Select a basis to open its source.",
  "输入 > {0}": "input > {0}", "{0} 起生效": "from {0}", "相对筛选结果最高单价": "Relative to the highest price shown", "核对日期 {0}": "Checked {0}", "没有匹配的模型": "No matching model",
  "请选择先后两次不同的成功采样。": "Choose two different samples, the earlier one first.", "两次模型范围不同，差额包含统计范围变化。": "The two samples cover different models. ", "缓存读取 {0} · 其余 tokens {1} · {2} / {3} 个模型的文件贡献有变化": "Cache reads {0} · other tokens {1} · files changed for {2} of {3} models", "缓存 {0} · 其余 {1}": "cache {0} · rest {1}", "{0} 项": "{0} changes",
  "两次摘要的文件贡献相同。": "No file changed.", "未能读取所选摘要，请重新选择或等待下次刷新。": "Could not read these samples. Choose again or wait for the next refresh.", "已启用历史摘要，等待第二次成功采样。": "Waiting for the second sample.", "暂时无法读取采样列表。": "The list of samples is not available right now.",
  "没有记录": "Nothing logged", "参考估价 {0}": "Estimate {0}", "当天没有带时间的本机记录。": "Nothing was logged on this day.", "用在哪些模型": "Models", "用在哪些项目": "Projects", "逐小时查看这一天": "See this day by hour", "当天全部模型": "All models of this day",
  "{0} 个项目": "{0} projects", "显示全部 {0} 个": "Show all {0}", "日志里没有写工作目录": "The log has no folder", "在总览里只看这个项目": "Show only this project in the overview", "未知项目": "Unknown project", "个人文件夹": "Home folder",
  "近 7 天": "Last 7 days", "近 30 天": "Last 30 days", "近 90 天": "Last 90 days", "本周": "This week", "上周": "Last week", "本月": "This month", "上月": "Last month", "今年": "This year", "时间范围": "Time range", "7 天": "7 days", "30 天": "30 days", "选择日期": "Choose dates", "开始": "From", "结束": "To",
  "昨天此刻": "yesterday at this time", "前一天": "the day before", "之前 {0} 天": "the {0} days before", "{0}没有记录": "Nothing logged for {0}", "与{0}持平": "Level with {0}", "是{0}的 {1} 倍": "{1} times {0}", "比{0}多 {1}": "{1} more than {0}", "比{0}少 {1}": "{1} less than {0}",
  "另有 {0} tokens 未定价": "{0} tokens unpriced", "缓存占费用": "Cache share of cost", "还有 {0} 项": "{0} more", "展开 {0}": "Open {0}", "缓存 {0}，其余 {1}。点一下只看它。": "Cache {0}, rest {1}. Select to show only this.", "全部 {0} 个模型": "All {0} models", "全部 {0} 个项目": "All {0} projects", "全部 {0} 个工具": "All {0} tools",
  "取消筛选 {0}": "Remove filter {0}", "看趋势": "See trend", "只看": "Only", "{0} 个模型，{1} 个项目，{2} 个来源": "{0} models, {1} projects, {2} tools", "暂无可估价用量": "Nothing to price yet", "估价覆盖 {0} 的用量": "{0} of usage is priced", "{0} tokens 无明细": "{0} tokens without details", "{0} tokens 没有时间，图上看不到": "{0} tokens have no time and are not in the chart",
  "缓存 {0}（{1}），其余 {2}": "Cache {0} ({1}), rest {2}", "暂无": "None yet", "已超过预算 {0}": "Over the budget of {0}", "预算 {0}，已用 {1}": "{1} of {0} used", "没有设预算": "No budget set", "会超出预算 {0}": "{0} over budget", "在预算之内，还剩 {0}": "Within budget, {0} left", "按最近 7 天平均每天 {0}": "At {0} a day, the average of the last 7 days", "没有保存成功，请重试。": "Not saved. Please try again.",
  "移除 {0}": "Remove {0}", "（暂无记录）": " (nothing logged)", "（未定价）": " (unpriced)", "所选时间没有记录": "Nothing logged in this period", "所选模型没有参考价格": "No price for this selection", "按小时": "by hour", "按日": "by day", "按周": "by week", "按月": "by month",
  "没有记录的时段按 0 显示。费用按用量发生当天的价格计算，DeepSeek 按谷价。": "Times without records show as 0. Costs use the price of the day, DeepSeek at off-peak.", "尚未到达": "Not yet", "最忙的时段：{0}": "Busiest: {0}", "超过 31 天时按星期合计，每格一小时，颜色越鲜明数值越高。": "Periods over 31 days are added up by weekday. One cell is one hour, stronger colour means more.", "每格一小时，颜色越鲜明数值越高。": "One cell is one hour, stronger colour means more.",
  "{0} 对比 {1}，两段都截至最后一天的 {2}。": "{0} against {1}, both up to {2} on the last day.", "更早的时间没有记录，对比可能不完整。": " Earlier days have no records, so the comparison may be incomplete.", "这段 {0} · 之前 {1} · 相差 {2}": "This period {0} · before {1} · change {2}", "所选范围没有可估价的记录": "Nothing to price in this selection", "未定价用量：这段 {0} tokens，之前 {1} tokens": "Unpriced: {0} tokens now, {1} before",
  "峰谷价": "Peak / off-peak", "这段时间无记录": "Nothing logged", "无明细 · 未定价": "No details · unpriced", "渠道参考": "Channel reference", "同系列": "Same series", "付费参考": "Paid version", "免费端点": "Free endpoint", "系列参考 · 峰谷": "Series · peak / off-peak", "标准价": "Standard", "暂无记录": "Nothing logged", "原参考价": "Earlier reference", "长上下文": "Long context",
  "新增统计版本": "new in this sample", "本次未检出": "not found this time", "已核实压缩": "Verified compression", "新增计入": "Newly counted", "退出计入": "No longer counted", "计数变化": "Changed"
};
const LANG = (() => {
  let kept = "";
  try { kept = localStorage.getItem("monitor-lang") || ""; } catch {}
  return kept === "en" || kept === "zh" ? kept : navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
})();
/* t("比{0}多 {1}", a, b) */
const t = (text, ...values) => (LANG === "en" && EN[text] || text).replace(/\{(\d)\}/g, (_, i) => values[i]);
async function switchLanguage(next) {
  try { localStorage.setItem("monitor-lang", next); } catch {}
  /* The menu bar and notifications use the same language. */
  try { await fetch("/api/settings", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({lang: next})}); } catch {}
  location.reload();
}
if (LANG === "en") {
  document.documentElement.lang = "en";
  document.addEventListener("DOMContentLoaded", () => {
    const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) { const text = n.data.trim(); if (EN[text]) n.data = n.data.replace(text, EN[text]); }
    for (const node of document.querySelectorAll("[aria-label],[title],[placeholder]")) for (const name of ["aria-label", "title", "placeholder"]) { const text = EN[node.getAttribute(name)]; if (text) node.setAttribute(name, text); }
  });
}
