"""融合「风险扫描 + 场景推演」的交互式避错沙盘服务。

设计要点：
- 复用 agent_service.AgentService.infer 的确定性规则引擎与可信化框架
  （置信度 / 证据链 / 双AI复核 / 条款溯源 / 可选 LLM 旁白）。
- 叠加 scan_service 的「关联案例」能力（命中高危/中危关键词时链接已发布案例）。
- 新增「仿真世界反应 + 下一步分支」：把一次性分类器升级为可交互的逐步推演闭环，
  风险评估结果永远以确定性规则引擎为准（LLM 仅作自然语言增强，可离线降级）。
"""
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models.case_entry import CaseEntry
from app.services.agent_service import (
    AgentService,
    _keyword_hits,
    _ref_based_level,
    _is_domain_input,
    _consequence_text,
    _correction_text,
    _compute_confidence,
    _build_evidence,
    _safe_context_override,
    _HARD_DANGER,
)


def _related_case_ids(db: Session, behavior: str) -> List[int]:
    """命中高危/中危关键词时，按关键词检索已发布案例（取 scan 的能力）。"""
    hits = _keyword_hits(behavior)
    kw_focus = (hits["high"] + hits["medium"])[:1]
    if not kw_focus:
        return []
    cases = (
        db.query(CaseEntry)
        .filter(CaseEntry.behavior.contains(kw_focus[0]), CaseEntry.status == "approved")
        .limit(3)
        .all()
    )
    return [c.id for c in cases]


# ===== 前序风险累积（沙盘上下文记忆第 2 条）=====
# 这些词表示学生「正在纠正/恢复安全」，用于判断前序风险是否已被消解。
# 仅用于叙事层面的累积判断，不参与等级/分数/整改的确定性判定。
_REMEDIATION_HINTS = (
    "补救", "纠正", "改正", "更正", "复位", "恢复安全", "重新按", "按规范", "按规程",
    "佩戴", "戴好", "穿戴", "断电", "切断电源", "关闭电源", "熄灭", "盖好",
    "停止", "暂停", "停下", "撤离", "求助", "请教", "报告老师", "呼叫老师",
    "清理", "收拾", "归位", "重新检查", "复查", "确认安全", "检查气密", "验纯",
)


def _risk_scan(step_text: str) -> str:
    """对单条步骤文本做确定性风险信号扫描，返回 high / medium / none。

    只依据关键词与明确危险短语（与规则引擎同一套真相源），不调用 LLM。
    """
    text = (step_text or "").strip()
    if not text:
        return "none"
    hits = _keyword_hits(text)
    if hits["high"] or any(d in text for d in _HARD_DANGER):
        return "high"
    if hits["medium"]:
        return "medium"
    return "none"


def _is_remediation(step_text: str) -> bool:
    """步骤是否为「纠正 / 恢复安全 / 暂停求助」等正向消解动作。"""
    text = (step_text or "").strip()
    if not text:
        return False
    # 明确危险动作不能被「戴好护目镜」这类防护动作消解（PPE 是必要非充分条件，
    # 与规则引擎 _ppe_downgrade_blocked 同口径）。
    if any(d in text for d in _HARD_DANGER):
        return False
    if any(h in text for h in _REMEDIATION_HINTS):
        return True
    # 本身被安全语境判定为低风险的正确执行动作，也视为消解
    if _safe_context_override(text, "high") == "low":
        return True
    return False


def _accumulated_risk(history: List[str]) -> dict:
    """按时间顺序扫描前序步骤，得到「仍然遗留」的风险状态。

    规则：
    - 高危/中危步骤抬升遗留等级（high > medium）并计数；
    - 补救/纠正/暂停求助等正向动作把遗留等级降一级（high→medium→none）；
    - 返回 level 为 none/medium/high，counts 供世界反应叙述具体化。

    注意：本函数只服务叙事累积，绝不修改 res 中的 level/risk_score/correction。
    """
    rank = {"none": 0, "medium": 1, "high": 2}
    inv = {v: k for k, v in rank.items()}
    cur = 0
    high_n = 0
    med_n = 0
    remed_n = 0
    for raw in (history or []):
        text = str(raw).strip()
        if not text:
            continue
        sig = _risk_scan(text)
        if sig == "high":
            high_n += 1
            cur = max(cur, 2)
            continue
        if sig == "medium":
            med_n += 1
            cur = max(cur, 1)
            continue
        if _is_remediation(text):
            remed_n += 1
            cur = max(0, cur - 1)
    return {
        "level": inv[cur],
        "high_count": high_n,
        "medium_count": med_n,
        "remediation_count": remed_n,
    }


def _simulate_world(res: dict, step: str, history: List[str], prior: Optional[dict] = None):
    """根据风险等级生成仿真世界反应与下一步分支选项。

    返回 (world_reaction, next_options, terminated, termination_reason)。
    旁白优先展示 LLM 文本（解决「LLM 未展示」问题），无模型时降级为规则后果文案。

    上下文记忆（第 2 条）：前序步骤中「未纠正的高/中危」会被扫描出来，
    在当前步的世界反应/分支/终止理由中体现风险累积；补救动作会消解累积。
    注意：这里只改叙事字段（world_reaction / next_options / terminated / termination_reason），
    绝不修改 res 中的 level / risk_score / correction —— 规则引擎仍是唯一真相源。
    """
    level = res.get("level", "none")
    consequence = res.get("consequence", "")
    correction = res.get("correction", "")
    actor_reply = (res.get("actor_reply") or "").strip()
    step_no = len(history) + 1

    narrator = actor_reply or consequence.strip()

    # —— 前序风险累积（确定性文本扫描，不调用 LLM，不改判定字段）——
    if prior is None:
        prior = _accumulated_risk(history)
    prior_level = prior.get("level", "none")
    prior_high = prior.get("high_count", 0)
    prior_med = prior.get("medium_count", 0)
    now_remediation = _is_remediation(step)

    # 累积前缀：把前序隐患显式写进世界反应，让「上下文记忆」可被学生看见
    accum_prefix = ""
    if prior_level != "none":
        desc = []
        if prior_high:
            desc.append(f"{prior_high} 步高危")
        if prior_med:
            desc.append(f"{prior_med} 步中危")
        desc_text = "、".join(desc) or "未纠正风险"
        # 遗留等级降到 medium 说明前序风险已被部分纠正，措辞避免夸大
        status = "未纠正" if prior_level == "high" else "未完全消除"
        if now_remediation or level in ("low", "none"):
            accum_prefix = (
                f"【累积视角】前序有 {desc_text}{status}；"
                + ("本步已着手纠正，累积风险开始回落。" if now_remediation
                   else "当前步虽未新增高危，仍建议先回头消除隐患再继续。")
            )
        else:
            accum_prefix = (
                f"【累积风险⚠️】前序有 {desc_text}{status}，"
                "当前继续危险操作会使隐患叠加、后果放大。"
            )
    elif now_remediation:
        accum_prefix = "【风险缓解✅】本步为纠正/恢复安全操作，现场状态趋于稳定。"

    def wrap(text: str) -> str:
        return f"{accum_prefix} {text}" if accum_prefix else text

    # 补救分支的提示：前序有遗留隐患时，提示本步可一并清除
    remediation_hint = correction or "立即按规范纠正"
    if prior_level != "none":
        remediation_hint += "；同时消除前序遗留隐患"

    # 前序已遗留高危、当前又继续危险操作（高危/中危且非补救）→ 累积失控，叙事上终止。
    # 放在各等级分支之前，使「当前中危但前序高危未纠正」也能触发累积终止。
    cumulative_redline = (
        prior_level == "high" and not now_remediation and level in ("high", "medium")
    )
    if cumulative_redline:
        reason = "前序高危操作未纠正即继续危险操作，风险累积失控，已中断推演"
        world_reaction = wrap(
            f"【第 {step_no} 步 · 累积红线】{narrator} "
            "前序高危隐患尚未消除就继续操作，风险已累积到不可控，推演在此中断。"
        )
        return world_reaction, [], True, reason

    if level == "high":
        # 仅当属于明确危险动作（红线）时才中断推演；否则严重但可补救，给出纠偏分支继续循环
        if any(d in step for d in _HARD_DANGER):
            reason = (
                f"触发高危红线（前序另有 {prior_high} 步高危未纠正），已中断推演"
                if prior_high > 0 else "触发高危红线，已中断推演"
            )
            world_reaction = wrap(
                f"【第 {step_no} 步 · 高危红线】{narrator} "
                "此操作极可能引发事故，推演在此中断以规避真实伤害。"
            )
            return world_reaction, [], True, reason
        world_reaction = wrap(
            f"【第 {step_no} 步 · 高危】{narrator} "
            "此步骤风险很高，建议立即纠正后再继续。"
        )
        next_options = [
            {"label": "立即按规范补救", "hint": remediation_hint, "suggest_next": correction},
            {"label": "继续当前操作（暂不处理）", "hint": "风险未消除，可能升级",
             "suggest_next": f"在风险未消除的情况下继续：{step}"},
            {"label": "暂停并求助指导老师", "hint": "最稳妥的做法", "suggest_next": "暂停操作并呼叫指导老师到场确认安全"},
        ]
        return world_reaction, next_options, False, ""

    if level == "medium":
        world_reaction = wrap(
            f"【第 {step_no} 步 · 中危】{narrator} "
            "若此时不处理，风险可能在后续步骤中累积放大。"
        )
        next_options = [
            {"label": "立即按规范补救", "hint": remediation_hint, "suggest_next": correction},
            {"label": "继续当前操作（暂不处理）", "hint": "风险未消除，可能升级",
             "suggest_next": f"在风险未消除的情况下继续：{step}"},
            {"label": "暂停并求助指导老师", "hint": "最稳妥的做法",
             "suggest_next": "暂停操作并呼叫指导老师到场确认安全"},
        ]
        return world_reaction, next_options, False, ""

    if level == "low":
        world_reaction = wrap(
            f"【第 {step_no} 步 · 低危】{narrator} "
            "风险较低，仍建议按规范执行以避免意外。"
        )
        next_options = [
            {"label": "规范完成本步并继续", "hint": correction or "保持当前规范操作",
             "suggest_next": correction or "继续下一步规范操作"},
            {"label": "继续当前操作", "hint": "风险较低", "suggest_next": f"继续：{step}"},
        ]
        return world_reaction, next_options, False, ""

    # none：安全
    world_reaction = wrap(f"【第 {step_no} 步 · 安全】{narrator} 操作合规，可继续。")
    next_options = [{"label": "继续下一步", "hint": "保持规范即可", "suggest_next": ""}]
    return world_reaction, next_options, False, ""


async def simulate_step(db: Session, step: str, scene_id: str = "", history: Optional[List[str]] = None) -> dict:
    """融合推演：逐步风险分析 + 可信化标签 + 关联案例 + 仿真世界反应 + 下一步分支。"""
    history = history or []
    scene_type = scene_id or "experiment"

    # 1) 复用推演的可信化判定（确定性规则引擎永远是真相源）；AI 增强非阻塞。
    # history 只用于 LLM 旁白 prompt 的叙事连贯（如「承接上一步」），
    # 绝不参与关键词/RAG/等级/分数判定；真正的风险累积在 _simulate_world 叙事层实现。
    res = await AgentService(db).infer(step, scene_type, history)

    # 1.5) 安全语境修正：规避/正确执行危险动作的步骤不应判高危，并重算一致性字段
    new_level = _safe_context_override(step, res["level"])
    if new_level != res["level"]:
        hits = _keyword_hits(step)
        refs = res.get("source_refs", [])
        ref_level = _ref_based_level(step, refs)
        # 降级后的分数以目标等级为基线 + 关键词加成 + 长度修正；
        # 避免 RAG 误匹配（如"正确稀释浓硫酸"匹配到"将水倒入浓硫酸"高危条款）
        # 把安全操作重新拉回高分。
        base = {"high": 75.0, "medium": 45.0, "low": 20.0}[new_level]
        bonus = min(len(hits.get("high", [])), 4) * 5 + min(len(hits.get("medium", [])), 4) * 4
        score = max(5, min(100, round(base + bonus + min(len(step), 30) * 0.2, 1)))
        res["level"] = new_level
        res["risk_score"] = score
        res["score_breakdown"] = [
            {"factor": "安全语境修正后基线分", "detail": f"修正为{new_level}风险", "delta": base},
            {"factor": "关键词命中加成", "detail": f"高危{len(hits.get('high', []))} 中危{len(hits.get('medium', []))}", "delta": bonus},
            {"factor": "行为描述长度修正", "detail": f"{min(len(step), 30)} 字", "delta": round(min(len(step), 30) * 0.2, 1)},
        ]
        res["consequence"] = _consequence_text(step, res["level"], hits, refs)
        res["correction"] = _correction_text(step, res["level"], hits, refs)
        res["confidence"] = _compute_confidence(res["level"], hits, refs, ref_level)
        res["evidence"] = _build_evidence(step, hits, refs, ref_level, _is_domain_input(step))

    # 2) 叠加扫描能力：关联案例 + 匹配条款（与 scan 一致）
    res["related_case_ids"] = _related_case_ids(db, step)
    res["matched_clauses"] = [r.get("clause_ref", "") for r in res.get("source_refs", [])][:2]

    # 3) 仿真世界反应 + 分支（把一次性分类器升级为交互闭环）
    # 先扫描前序遗留风险（叙事层），一次算出供世界反应与前端展示共用。
    prior = _accumulated_risk(history)
    world_reaction, next_options, terminated, termination_reason = _simulate_world(res, step, history, prior)
    res["risk_accumulation"] = prior
    res["world_reaction"] = world_reaction
    res["next_options"] = next_options
    res["terminated"] = terminated
    res["termination_reason"] = termination_reason
    res["step_no"] = len(history) + 1
    return res
