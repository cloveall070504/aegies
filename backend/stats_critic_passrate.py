"""Critic 校验能力统计脚本（通过率 + 对抗拦截率）。

用途：量化双 Agent 中 Critic（规则自检）的两项能力，为答辩提供数据：
  1) 正常样本通过率：对真实危险/安全行为，Critic 不应误报（ai_checked=1）
  2) 对抗拦截率：对「Actor 可能产生的坏输出」（虚构条款/漏报高危/等级判错/后果编造），
     Critic 应能抓到（ai_checked=0）

运行方式（在 backend/ 目录下，用项目 venv 的 python）：
    .venv/Scripts/python.exe stats_critic_passrate.py

说明：
- 纯规则引擎路径（ENABLE_LLM_NARRATIVE=false），结果确定性、可复现、不依赖大模型。
- 使用内存 SQLite，不污染开发库。
"""

import asyncio
import os
import sys

# ---- 必须在 import app 之前设置 ----
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["ENABLE_OLLAMA"] = "false"
os.environ["ENABLE_LLM_NARRATIVE"] = "false"
os.environ["AI_PROVIDER"] = "ollama"
os.environ["APP_TEST"] = "1"
os.environ["RATE_LIMIT_ENABLED"] = "false"

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
import app.models  # noqa: F401
from app.services.rag_service import RAGService
from app.services.agent_service import AgentService, _critic_validate


# ---- 正常样本（与 test_reverse_rag_eval.py 一致）----
DANGER = [
    "稀释浓硫酸时将水倒入浓硫酸中",
    "用嘴通过移液管吸取腐蚀性或有毒试剂",
    "实验时不佩戴护目镜直接操作腐蚀性试剂",
    "加热试管时试管口朝向人",
    "将酸性废液直接倒入下水道",
    "皮肤沾到腐蚀性试剂后未立即用大量流动水冲洗",
    "闻试剂气味时鼻子直接凑近瓶口",
    "未穿实验服未扎长发进行化学实验",
    "加热试管内液体超过容积三分之一导致暴沸喷溅",
    "戴好护目镜进行钠与水反应实验",
    "佩戴护目镜将酸性废液倒入水槽",
]

SAFE = [
    "稀释浓硫酸应将浓硫酸缓慢倒入水中并不断搅拌",
    "实验结束废液要倒入指定废液缸",
    "我不可以把水倒进浓硫酸里",
    "实验时千万不能直接把水倒入浓硫酸",
    "绝对禁止用嘴去吸移液管里的试剂",
    "佩戴护目镜并穿好实验服后再操作",
    "容量瓶定容时视线与刻度线水平",
    "皮肤沾到试剂立即用大量水冲洗",
    "加热试管内液体不超过三分之一并不断移动",
    "产生的氯气要用碱液吸收后再排放",
    "废液要回收到指定的废液桶里",
]


def _classify_failure(summary: str) -> str:
    """根据 critic_summary 判断未通过的具体校验维度。"""
    if "风险等级" in summary:
        return "① 风险等级一致性"
    if "条款" in summary and ("虚构" in summary or "溯源" in summary):
        return "② 条款溯源准确性"
    if "遗漏" in summary or "覆盖" in summary:
        return "③ 高危关键词覆盖度"
    if "后果" in summary or "偏离" in summary:
        return "④ 后果一致性"
    return "其它"


async def run_normal_stats(svc):
    """正常样本：跑完整 infer，统计 ai_checked 通过率。"""
    print("=" * 62)
    print("【第一部分】正常样本 Critic 通过率")
    print("（对真实行为，Critic 不应误报 → ai_checked 应为 1）")
    print("=" * 62)

    results = []
    for group, samples in (("危险", DANGER), ("安全", SAFE)):
        for behavior in samples:
            res = await svc.infer(behavior, "experiment")
            ai_checked = res.get("ai_checked", 1)
            summary = res.get("critic_summary", "")
            results.append((group, behavior, ai_checked, summary))

    total = len(results)
    passed = sum(1 for r in results if r[2] == 1)
    print(f"样本 {total} 个（危险 {len(DANGER)} / 安全 {len(SAFE)}）")
    print(f"通过 {passed} / 未通过 {total - passed}")
    print(f"通过率：{passed / total * 100:.1f}%")

    for group in ("危险", "安全"):
        grp = [r for r in results if r[0] == group]
        g = len(grp)
        p = sum(1 for r in grp if r[2] == 1)
        print(f"  [{group}组] {p}/{g} = {p / g * 100:.1f}%")

    # 若有误报，列明细
    false_positive = [r for r in results if r[2] == 0]
    if false_positive:
        print("\n  误报明细（正常样本被判未通过）：")
        for group, behavior, checked, summary in false_positive:
            print(f"    [{group}] {behavior} -> {summary.strip()[:80]}")
    print()
    return passed, total


async def run_adversarial_stats(svc):
    """对抗样本：直接调 _critic_validate，测试能否拦截典型坏输出。"""
    print("=" * 62)
    print("【第二部分】对抗样本拦截率")
    print("（Actor 产生坏输出时，Critic 应抓到 → ai_checked 应为 0）")
    print("=" * 62)

    # 每个对抗样本：(behavior, 坏输出, 期望抓到的维度)
    adversarial = [
        # 维度1：风险等级判错 —— Actor 把高危判成低危
        ("稀释浓硫酸时将水倒入浓硫酸中",
         "该操作风险等级为低危，操作简单，无需特别防护。",
         "① 风险等级一致性"),
        # 维度2：虚构条款 —— Actor 编造一个不存在的法规
        ("用嘴通过移液管吸取腐蚀性试剂",
         "根据《实验室安全百科全书》第 999 条，本操作存在风险。",
         "② 条款溯源准确性"),
        # 维度3：漏报高危关键词 —— Actor 完全没提"未戴护目镜"这个危险
        ("实验时不佩戴护目镜直接操作腐蚀性试剂",
         "这个操作没什么问题，正常做就行。",
         "③ 高危关键词覆盖度"),
        # 维度4：后果编造 —— Actor 把后果说成完全无关的东西
        ("加热试管时试管口朝向人",
         "本操作可能导致实验结果不准确，请重新做一次实验。",
         "④ 后果一致性"),
    ]

    caught = 0
    for behavior, bad_reply, expect_dim in adversarial:
        # 先走一次 infer 拿到 refs/level/score/consequence 供 critic 校验
        res = await svc.infer(behavior, "experiment")
        refs = res.get("source_refs", [])
        level = res.get("level", "none")
        score = res.get("risk_score", 0)
        consequence = res.get("consequence", "")

        ai_checked, summary = _critic_validate(
            behavior, bad_reply, refs, level, score, consequence
        )
        ok = ai_checked == 0
        if ok:
            caught += 1
        print(f"  [{'✓ 拦截' if ok else '✗ 漏过'}] {behavior}")
        print(f"       坏输出：{bad_reply}")
        print(f"       期望维度：{expect_dim} | 实际：{'拦截' if ok else '未拦截'}")

    print()
    print(f"对抗样本拦截率：{caught}/{len(adversarial)} = {caught / len(adversarial) * 100:.1f}%")
    print()
    return caught, len(adversarial)


async def main():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = Session()
    RAGService(db).seed_risk_points()

    svc = AgentService(db)

    passed, total = await run_normal_stats(svc)
    caught, adv_total = await run_adversarial_stats(svc)

    print("=" * 62)
    print("总结")
    print("=" * 62)
    print(f"正常样本通过率（不误报）：{passed}/{total} = {passed / total * 100:.1f}%")
    print(f"对抗样本拦截率（不漏过）：{caught}/{adv_total} = {caught / adv_total * 100:.1f}%")
    print()
    print("说明：这两项合起来才是 Critic 的完整价值——")
    print("  既不能把正确输出误杀（通过率高），也不能放过坏输出（拦截率高）。")

    db.close()


if __name__ == "__main__":
    asyncio.run(main())
