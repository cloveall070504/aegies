"""传感器数据上报接口（软硬件结合 · 物联网方向）。

设计思路：
- 传感器给的是「数值」（温度/气体浓度/火焰），规则引擎要吃「行为描述文本」。
- 本模块做「桥」：把传感器数值按阈值转成一句行为描述，再喂给现有规则引擎，
  复用同一套「唯一真相源」判定，不重复建设 AI 逻辑。
- 诚实降级：判定走确定性规则引擎，不依赖大模型，传感器告警可靠。
"""
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.user import User
from app.services.agent_service import AgentService
from app.utils.response import ok


router = APIRouter(prefix="/sensor", tags=["传感器"])


# ---------------- 请求体 ----------------
class SensorData(BaseModel):
    sensor: str              # temperature / flammable_gas / toxic_gas / flame
    value: float             # 数值（℃ / %LEL / ppm / 0或1）
    unit: str = ""           # 可选单位说明


# 阈值表：传感器类型 -> (危险阈值, 行为描述模板)
# value >= danger 时才生成行为、触发告警；低于阈值返回 none（正常，不告警）
THRESHOLDS = {
    "temperature":   (80, "反应温度升至 {v}℃，超出安全范围，存在暴沸或起火风险"),
    "flammable_gas": (10, "可燃气体浓度达 {v}%LEL，存在泄漏或起火风险"),
    "toxic_gas":     (50, "有毒气体浓度达 {v}ppm，存在中毒风险"),
    "flame":         (1,  "检测到明火，存在火灾风险"),
}


@router.post("/report")
async def sensor_report(payload: SensorData, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """传感器上报：数值 → 阈值判断 → 行为描述 → 规则引擎判定 → 返回风险 + 告警建议。

    低于危险阈值时返回 level=none、must_warn=False（正常，不告警），
    避免传感器噪声频繁触发告警（消抖由前端/硬件端配合「连续 N 次超标才告警」完成）。
    """
    rule = THRESHOLDS.get(payload.sensor)
    if not rule:
        return ok({"level": "none", "must_warn": False, "tip": f"未知传感器类型：{payload.sensor}"})

    danger, text_tpl = rule
    if payload.value < danger:
        return ok({"level": "none", "must_warn": False, "sensor": payload.sensor, "value": payload.value})

    # 数值 → 行为描述 → 复用规则引擎判定
    behavior = text_tpl.format(v=payload.value)
    result = await AgentService(db).infer(behavior, "experiment")

    return ok({
        "sensor": payload.sensor,
        "value": payload.value,
        "behavior": behavior,
        "level": result["level"],
        "risk_score": result["risk_score"],
        "consequence": result["consequence"],
        "correction": result["correction"],
        "must_warn": result["level"] in ("high", "medium"),
    })


@router.get("/thresholds")
def sensor_thresholds(user: User = Depends(get_current_user)):
    """返回各传感器阈值（供前端/硬件端参考，便于统一配置）。"""
    return ok({k: v[0] for k, v in THRESHOLDS.items()})
