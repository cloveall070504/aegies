"""视觉识别接口（软硬件结合 · 摄像头方向）。

链路：摄像头截图 → 千问 VL（qwen3-vl-plus）识别 → 行为描述文本
      → 复用 vision-check 的规则引擎判定 → 返回风险 + 后果 + 纠正。

设计要点：
- 图片先经 VL 转成「行为描述文本」，再走规则引擎判定（唯一真相源）。
  VL 只负责「看懂画面」，风险判定仍由确定性规则引擎完成，不依赖 VL 的判定正确性。
- 诚实降级：VL 调用失败时返回 available=False + 提示，不假装能看。
"""
import base64
import json as _json
import re

import httpx
from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.core.deps import get_current_user
from app.database import get_db
from app.models.user import User
from app.services.agent_service import AgentService
from app.services import coach_service as coach
from app.utils.response import ok


router = APIRouter(prefix="/vision", tags=["视觉识别"])

# 视觉模型：与文本 OPENAI_MODEL 不同，视觉用专用 VL 模型
VL_MODEL = "qwen3-vl-plus"

# 引导 VL 输出「行为描述」的提示词（重点是动作 + 防护 + 危险点）
_VL_PROMPT = (
    "你是化学实验安全巡查员。请用一句简洁的中文描述图中人物的实验操作，"
    "重点说明：正在做什么动作、手持/操作什么器材、是否佩戴防护装备（护目镜/手套/实验服）、"
    "试管口或瓶口朝向、是否存在危险操作（如向浓硫酸倒水、直接闻试剂、加热试管口朝人等）。"
    "只描述客观事实，不要下结论。"
)


class ImageReq(BaseModel):
    image: str = ""          # base64 编码的图片（可含 data:image/...;base64, 前缀）
    question: str = ""       # 可选：附加问题（供 vision-ask 使用）


def _call_vl(image_b64: str, prompt: str) -> str | None:
    """调用千问 VL 把图片转成文字描述；失败返回 None（由调用方降级）。"""
    if not settings.OPENAI_API_KEY:
        return None
    # 兼容两种入参：纯 base64，或带 data:image/...;base64, 前缀
    if not image_b64.startswith("data:"):
        image_b64 = f"data:image/jpeg;base64,{image_b64}"
    try:
        resp = httpx.post(
            f"{settings.OPENAI_API_BASE}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.OPENAI_API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "model": VL_MODEL,
                "messages": [{
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": image_b64}},
                        {"type": "text", "text": prompt},
                    ],
                }],
                "max_tokens": 200,
                "temperature": 0.3,
                "stream": False,
            },
            timeout=httpx.Timeout(connect=10.0, read=60.0, write=10.0, pool=10.0),
        )
        resp.raise_for_status()
        data = resp.json()
        text = data.get("choices", [{}])[0].get("message", {}).get("content", "").strip()
        return text or None
    except Exception:
        return None


async def _call_vl_stream(image_b64: str, prompt: str):
    """流式调用千问 VL：逐个 yield 文字片段；失败则静默结束（由调用方降级）。"""
    if not settings.OPENAI_API_KEY:
        return
    if not image_b64.startswith("data:"):
        image_b64 = f"data:image/jpeg;base64,{image_b64}"
    payload = {
        "model": VL_MODEL,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": image_b64}},
                {"type": "text", "text": prompt},
            ],
        }],
        "max_tokens": 200,
        "temperature": 0.3,
        "stream": True,
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=10.0, read=60.0, write=10.0, pool=10.0)) as client:
            async with client.stream(
                "POST",
                f"{settings.OPENAI_API_BASE}/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.OPENAI_API_KEY}",
                    "Content-Type": "application/json",
                },
                json=payload,
            ) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        obj = _json.loads(data)
                    except Exception:
                        continue
                    delta = obj.get("choices", [{}])[0].get("delta", {}).get("content", "")
                    if delta:
                        yield delta
    except Exception:
        return


@router.post("/describe")
async def vision_describe(payload: ImageReq, user: User = Depends(get_current_user)):
    """摄像头截图 → 行为描述文本（供 vision-check 复用）。

    返回 frame_description；若 VL 不可用，返回 available=False 并如实说明。
    """
    if not payload.image:
        return ok({"available": False, "frame_description": "", "reason": "未收到图片。"})

    description = _call_vl(payload.image, _VL_PROMPT)
    if not description:
        return ok({"available": False, "frame_description": "", "reason": "视觉模型不可用或未配置密钥。"})

    return ok({"available": True, "frame_description": description})


@router.post("/check")
async def vision_check(payload: ImageReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """图片 → VL 描述 → 规则引擎判定 → 风险 + 后果 + 纠正（一条龙）。

    这是方向②的核心闭环：摄像头拍到的画面，最终由规则引擎给出安全结论。
    """
    if not payload.image:
        return ok({"available": False, "must_warn": False, "tip": "未收到图片。"})

    description = _call_vl(payload.image, _VL_PROMPT)
    if not description:
        return ok({"available": False, "must_warn": False,
                   "tip": "视觉模型不可用，无法识别画面。请确认已配置千问 key 并开通 qwen3-vl-plus。"})

    # 复用规则引擎判定（与文字/语音/传感器同一条唯一事实源）
    result = await AgentService(db).infer(description, "experiment")
    out = coach.vision_advice(result["level"], result.get("consequence", ""), result.get("correction", ""))
    out["frame_description"] = description
    out["level"] = result["level"]
    out["risk_score"] = result["risk_score"]
    out["consequence"] = result.get("consequence", "")
    out["correction"] = result.get("correction", "")
    out["available"] = True
    return ok(out)


@router.post("/check/stream")
async def vision_check_stream(payload: ImageReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """图片 → VL 流式描述 → 规则引擎判定（SSE）。

    事件：start / delta（逐字画面描述）/ result（风险结论）/ done / error。
    演示体验：AI 识别过程逐字出现，不再卡在「识别中」。
    """
    async def _event_stream():
        if not payload.image:
            yield f'data: {{"type":"error","message":{_json.dumps("未收到图片", ensure_ascii=False)}}}\n\n'
            return

        yield 'data: {"type":"start"}\n\n'
        full = ""
        async for chunk in _call_vl_stream(payload.image, _VL_PROMPT):
            full += chunk
            yield f'data: {{"type":"delta","text":{_json.dumps(chunk, ensure_ascii=False)}}}\n\n'

        if not full.strip():
            msg = "视觉模型不可用，无法识别画面。请确认已配置千问 key 并开通 qwen3-vl-plus。"
            yield f'data: {{"type":"error","message":{_json.dumps(msg, ensure_ascii=False)}}}\n\n'
            return

        # 复用规则引擎判定（与文字/语音/传感器同一条唯一事实源）
        result = await AgentService(db).infer(full, "experiment")
        out = coach.vision_advice(result["level"], result.get("consequence", ""), result.get("correction", ""))
        out["frame_description"] = full
        out["level"] = result["level"]
        out["risk_score"] = result["risk_score"]
        out["consequence"] = result.get("consequence", "")
        out["correction"] = result.get("correction", "")
        out["available"] = True
        yield f'data: {{"type":"result","payload":{_json.dumps(out, ensure_ascii=False)}}}\n\n'
        yield f'data: {{"type":"done","text":{_json.dumps(full, ensure_ascii=False)}}}\n\n'

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )
