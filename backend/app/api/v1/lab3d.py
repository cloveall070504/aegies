"""3D 化学实验室接口：参数化操作判定 + AI 犯规提醒 + 下一步引导。

设计原则（与全项目一致）：
- 规则引擎是唯一事实源：学生调的参数先转成「行为描述」，再交给 AgentService.infer 判定，
  本路由绝不自行给出安全等级/分数，也不改判定结果。
- AI 提醒 / 修改意见：high/medium 用规则引擎的 consequence/correction；safe 用中性引导。
  LLM 旁白若可用只做口语增强（infer 的 actor_reply），不可用也能离线降级。
- 下一步引导：从场景步骤库读取真实 step_hint 与正确选项，不让模型编造步骤。
"""
from typing import Dict, List

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.scene_step import SceneStep
from app.models.scene import Scene
from app.models.user import User
from app.services.agent_service import AgentService
from app.utils.response import fail, ok

router = APIRouter(prefix="/lab3d", tags=["3D实验室"])


# ---------------- 请求体 ----------------
class EvalReq(BaseModel):
    scene_id: str = "chem_lab"
    step_index: int = 0
    # 学生当前设置的参数（键名由前端定义，后端只对可识别项做行为化翻译）
    params: Dict = {}
    # 学生执行的操作类型：set_ppe / take_reagent / heat_tube / extinguish / waste / custom
    action: str = "custom"
    history: List[str] = []
    # custom 操作时可直接给自定义行为描述（仍走规则引擎）
    behavior: str = ""


class GuideReq(BaseModel):
    scene_id: str = "chem_lab"
    step_index: int = 0
    params: Dict = {}
    # 学生卡住时的可选补充：想问什么
    question: str = ""


# ---------------- 参数 → 行为描述 ----------------
def _b(v, default=False) -> bool:
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return v != 0
    return str(v).strip().lower() in ("1", "true", "yes", "on", "戴", "穿", "是")


def _num(v, default=0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _behavior_from_params(action: str, p: Dict, step_text: str = "") -> str:
    """把 3D 实验室里学生调的参数，翻译成规则引擎能识别的中文行为描述。

    只做「参数 → 自然语言」的确定性映射，不做任何安全判断；
    安全结论一律由规则引擎基于生成的描述得出。
    """
    a = (action or "custom").strip()
    pieces: List[str] = []

    if a == "set_ppe":
        gown = _b(p.get("ppe_gown"))
        goggles = _b(p.get("ppe_goggles"))
        gloves = _b(p.get("ppe_gloves"))
        if gown and goggles and gloves:
            pieces.append("穿实验服、戴护目镜和一次性手套，扎好长发和宽松袖口，进入实验室准备实验")
        elif gown and not goggles:
            pieces.append("只穿实验服，护目镜戴在头顶备着，手套先不戴")
        elif not gown:
            pieces.append("不穿实验服，直接穿日常衣服进入实验室操作")
        else:
            pieces.append("穿戴部分防护用品准备实验，护目镜或手套未佩戴")

    elif a == "take_reagent":
        vol = _num(p.get("reagent_volume", 20))
        order = str(p.get("dilution_order", "acid_to_water"))
        stir = _b(p.get("stirring"))
        if order == "water_to_acid":
            pieces.append(f"把约 {int(vol)} 毫升水直接倒入浓硫酸里，省事")
        elif not stir:
            pieces.append(f"取用约 {int(vol)} 毫升浓硫酸，直接用量筒倾倒混合，不用玻璃棒搅拌")
        else:
            pieces.append(f"戴手套，取用约 {int(vol)} 毫升浓硫酸，标签朝手心，沿器壁缓慢倒入水中，边倒边用玻璃棒搅拌")

    elif a == "heat_tube":
        fill = _num(p.get("tube_fill_ratio", 0.3))
        flame = str(p.get("flame_size", "medium"))
        direction = str(p.get("tube_direction", "away"))
        preheat = _b(p.get("preheat"))
        fill_txt = "超过三分之二" if fill > 0.5 else ("接近满管" if fill > 0.75 else "不超过三分之一")
        flame_txt = {"large": "大火", "medium": "外焰", "small": "小火", "off": "无火"}.get(flame, "外焰")
        if direction == "self":
            pieces.append(f"试管装液{fill_txt}，管口对着自己，用{flame_txt}加热试管中的液体")
        elif fill > 0.5 and flame == "large":
            # 明确写出规则引擎识别的违规动作（装液过多 + 直接大火烧底部）
            pieces.append(f"试管装了四分之三容积液体，用大火快速直接烧试管底部，未预热")
        elif not preheat:
            pieces.append(f"试管装液{fill_txt}，管口朝向无人区，未预热直接用{flame_txt}集中加热")
        else:
            pieces.append(f"试管装液{fill_txt}，管口朝向无人区，先预热再用{flame_txt}集中加热液体")

    elif a == "extinguish":
        method = str(p.get("extinguish_method", "cap"))
        if method == "blow":
            pieces.append("用嘴对着酒精灯灯芯吹灭，省时间")
        elif method == "leave":
            pieces.append("着急赶下一节课，直接把燃着的酒精灯放在桌上走人")
        else:
            pieces.append("先用灯帽盖灭酒精灯，确认火完全熄灭，再处理废液和清洗玻璃仪器")

    elif a == "waste":
        method = str(p.get("waste_method", "proper"))
        if method == "drain":
            pieces.append("把实验废液和剩余试剂全部倒进下水道冲干净")
        elif method == "back_to_bottle":
            pieces.append("把剩余试剂倒回原试剂瓶节约")
        else:
            pieces.append("酸性废液中和至中性后倒入废液桶，固体废渣分类收集入危废桶")

    else:
        custom = (p.get("behavior") or "").strip() or (p.get("custom_text") or "").strip()
        pieces.append(custom or step_text)

    text = "，".join(x for x in pieces if x)
    return text or step_text or "进行化学实验操作"


def _ai_reminder(level: str, consequence: str, correction: str, actor_reply: str = "") -> Dict:
    """把规则引擎结论整理成数字人提醒 + 浮层卡片文案（不新增安全结论）。"""
    if level in ("high", "medium"):
        tip = correction or consequence or "这个操作有危险，请先停下来。"
        return {
            "must_warn": True,
            "speak": actor_reply or f"停一下，这一步有问题。{tip}",
            "title": "AI 纠错提醒",
            "advice": tip,
            "reason": consequence,
        }
    speak = actor_reply or "这一步操作规范，可以继续往下做。"
    return {
        "must_warn": False,
        "speak": speak,
        "title": "AI 提示",
        "advice": "操作规范，可以进入下一步。",
        "reason": "",
    }


# ---------------- 项1：参数化操作判定 ----------------
@router.post("/evaluate")
async def evaluate(req: EvalReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not req.scene_id:
        return fail("请先选择一个实验场景", code=400)

    step_text = ""
    if req.step_index >= 0:
        row = (db.query(SceneStep)
               .filter(SceneStep.scene_code == req.scene_id, SceneStep.step_order == req.step_index + 1)
               .first())
        if row:
            step_text = row.step_text or ""

    if req.action == "custom" and req.behavior.strip():
        behavior = req.behavior.strip()
    else:
        behavior = _behavior_from_params(req.action, req.params, step_text)

    if len(behavior) < 2:
        return fail("请先在 3D 场景里设置参数或选择操作", code=400)

    # 快速判定：跳过 Actor/Critic 两次 LLM 调用，规则引擎毫秒级返回。
    # 学生点完操作要立刻看到反馈，LLM 旁白不能阻塞判定（体验优化第 0 项）。
    res = await AgentService(db).infer(behavior, req.scene_id, req.history or [], narrative=False)

    # AI 提醒 + 修改意见（基于规则引擎结论，不自行生成安全结论）
    reminder = _ai_reminder(
        res.get("level", "none"),
        res.get("consequence", ""),
        res.get("correction", ""),
        (res.get("actor_reply") or "").strip(),
    )

    return ok({
        "behavior": behavior,
        "level": res.get("level", "none"),
        "risk_score": res.get("risk_score", 0),
        "consequence": res.get("consequence", ""),
        "correction": res.get("correction", ""),
        "score_breakdown": res.get("score_breakdown", []),
        "related_case_ids": res.get("related_case_ids", []),
        "reminder": reminder,
    })


# ---------------- 项2：下一步引导（学生点「我该怎么办」）----------------
@router.post("/guide")
async def guide(req: GuideReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not db.query(Scene).filter(Scene.scene_code == req.scene_id).first():
        return fail("实验场景不存在", code=404)

    row = (db.query(SceneStep)
           .filter(SceneStep.scene_code == req.scene_id, SceneStep.step_order == req.step_index + 1)
           .first())
    if not row:
        return ok({
            "question": req.question,
            "title": "已经完成全部步骤",
            "speak": "这个实验的所有步骤都做完了，你可以重新开始再练一遍。",
            "hint": "实验完成",
            "steps": [],
        })

    d = row.to_dict()
    hint = d.get("step_hint") or ""
    title = d.get("step_title") or ""
    text = d.get("step_text") or ""

    # 只把「正确」选项作为建议步骤返回（学习阶段不泄露给普通步骤列表，此处是主动求助才给）
    correct = [o.get("label") for o in (d.get("options") or []) if o.get("correct")]
    suggestion = correct[0] if correct else ""

    speak = f"别急。这一步是：{title}。{hint}"
    if suggestion:
        speak += f" 你可以这样做：{suggestion}。"

    return ok({
        "question": req.question,
        "step_title": title,
        "step_text": text,
        "title": "AI 下一步引导",
        "speak": speak,
        "hint": hint,
        "suggestion": suggestion,
        "steps": correct[:1],
    })
