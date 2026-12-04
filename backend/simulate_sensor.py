"""传感器模拟上报脚本（无需硬件，验证软硬结合链路）。

用途：模拟一套传感器（温度 + 可燃气体）的数据变化，定时 POST 到后端 /sensor/report，
验证「传感器数值 → 行为描述 → 规则引擎判定 → 告警」的完整闭环。

运行方式（在 backend/ 目录下，用项目 venv 的 python）：
    .venv/Scripts/python.exe simulate_sensor.py

说明：
- 需要后端已在运行（默认 127.0.0.1:8001）。
- 会先登录拿 token（student/123456），再用 token 调 /sensor/report。
- 温度从 40℃ 缓慢升到 95℃（跨过 80℃ 阈值触发告警），可燃气体保持正常，
  用来演示「正常时不告警、超标时告警」的对比。
"""

import asyncio
import os
import sys

import httpx

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8001/api/v1")


async def login(client: httpx.AsyncClient) -> str:
    r = await client.post(f"{BASE}/auth/login", json={"username": "student", "password": "123456"})
    r.raise_for_status()
    return r.json()["data"]["token"]


async def report(client: httpx.AsyncClient, token: str, sensor: str, value: float):
    r = await client.post(
        f"{BASE}/sensor/report",
        json={"sensor": sensor, "value": value},
        headers={"Authorization": f"Bearer {token}"},
    )
    d = r.json().get("data", {})
    level = d.get("level", "none")
    warn = "⚠️ 告警" if d.get("must_warn") else "  正常"
    print(f"  [{warn}] {sensor}={value} -> level={level}")
    if d.get("must_warn"):
        print(f"         后果：{d.get('consequence', '')[:50]}")
        print(f"         纠正：{d.get('correction', '')[:50]}")
    return d


async def main():
    async with httpx.AsyncClient(trust_env=False, timeout=30) as client:
        print("登录中...")
        token = await login(client)
        print("登录成功，开始模拟传感器数据\n")

        # 场景1：可燃气体保持正常（5%LEL，低于阈值10，不应告警）
        print("=== 场景1：可燃气体正常（5%LEL）===")
        await report(client, token, "flammable_gas", 5.0)
        print()

        # 场景2：温度从 40℃ 缓慢升到 95℃（跨过 80℃ 阈值）
        print("=== 场景2：温度缓慢上升（模拟加热过猛）===")
        for temp in [40, 55, 70, 82, 90, 95]:
            await report(client, token, "temperature", float(temp))
            await asyncio.sleep(1)
        print()

        # 场景3：可燃气体超标（15%LEL，超过阈值10，应告警）
        print("=== 场景3：可燃气体泄漏（15%LEL）===")
        await report(client, token, "flammable_gas", 15.0)
        print()

        # 场景4：火焰
        print("=== 场景4：检测到明火 ===")
        await report(client, token, "flame", 1.0)
        print()

    print("模拟完成。可看到：正常数据不告警，超标数据触发告警并给出后果+纠正。")


if __name__ == "__main__":
    asyncio.run(main())
