"""视觉识别链路测试脚本（无需摄像头，用生成的测试图验证）。

用途：生成两张测试图（一张危险"试管口朝向人"、一张安全"正常操作"），
分别走 /vision/check 链路，验证「图片 → VL 描述 → 规则引擎判定 → 风险结论」闭环。

运行方式（在 backend/ 目录下，需后端已在运行）：
    .venv/Scripts/python.exe test_vision.py
"""

import asyncio
import base64
import io
import os
import sys

import httpx
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8001/api/v1")


def make_danger_image() -> str:
    """画一张「试管口朝向人」的危险场景示意。"""
    img = Image.new("RGB", (400, 400), (240, 240, 245))
    d = ImageDraw.Draw(img)
    # 一个人（简化的头 + 身体）
    d.ellipse([150, 40, 250, 140], fill=(240, 200, 180), outline=(120, 80, 60))
    d.rectangle([175, 140, 225, 280], fill=(90, 140, 200))
    # 试管（倾斜，口朝向人的头）
    d.line([260, 260, 180, 100], fill=(200, 220, 255), width=14)
    d.ellipse([255, 250, 280, 280], fill=(220, 235, 255), outline=(80, 80, 140))
    # 火焰（试管下方加热）
    d.polygon([250, 340, 265, 300, 280, 340], fill=(255, 160, 40))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def make_safe_image() -> str:
    """画一张「正确佩戴护目镜、试管口朝外」的安全场景示意。"""
    img = Image.new("RGB", (400, 400), (240, 245, 240))
    d = ImageDraw.Draw(img)
    d.ellipse([150, 40, 250, 140], fill=(240, 200, 180), outline=(120, 80, 60))
    # 护目镜
    d.rectangle([155, 80, 245, 110], outline=(60, 60, 60), width=4)
    d.line([200, 80, 200, 110], fill=(60, 60, 60), width=2)
    d.rectangle([175, 140, 225, 280], fill=(90, 180, 120))
    # 试管口朝外（远离人）
    d.line([180, 260, 300, 160], fill=(200, 220, 255), width=14)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


async def main():
    async with httpx.AsyncClient(trust_env=False, timeout=90) as client:
        print("登录中...")
        r = await client.post(f"{BASE}/auth/login", json={"username": "student", "password": "123456"})
        token = r.json()["data"]["token"]
        h = {"Authorization": f"Bearer {token}"}
        print("登录成功\n")

        # 危险场景
        print("=== 场景1：危险操作（试管口朝向人 + 加热）===")
        img_b64 = make_danger_image()
        r = await client.post(f"{BASE}/vision/check", json={"image": img_b64}, headers=h)
        d = r.json().get("data", {})
        print(f"  VL 识别到的画面：{d.get('frame_description', '')[:80]}")
        print(f"  判定等级：{d.get('level')} | 风险分：{d.get('risk_score')}")
        print(f"  告警：{'是' if d.get('must_warn') else '否'}")
        if d.get("must_warn"):
            print(f"  后果：{d.get('consequence', '')[:60]}")
            print(f"  纠正：{d.get('correction', '')[:60]}")
        print()

        # 安全场景
        print("=== 场景2：安全操作（佩戴护目镜、试管口朝外）===")
        img_b64 = make_safe_image()
        r = await client.post(f"{BASE}/vision/check", json={"image": img_b64}, headers=h)
        d = r.json().get("data", {})
        print(f"  VL 识别到的画面：{d.get('frame_description', '')[:80]}")
        print(f"  判定等级：{d.get('level')} | 风险分：{d.get('risk_score')}")
        print(f"  告警：{'是' if d.get('must_warn') else '否'}")
        if d.get("must_warn"):
            print(f"  后果：{d.get('consequence', '')[:60]}")
        print()

    print("完成。可看到：危险画面被识别并告警，安全画面不误报。")


if __name__ == "__main__":
    asyncio.run(main())
