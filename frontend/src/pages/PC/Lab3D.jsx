import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { asList } from '../../api/client'
import { listScenes, getSceneSteps } from '../../api/scenes'
import { evaluateLab3D, guideLab3D } from '../../api/index'
import useDigitalHumanStore from '../../store/digitalHumanStore'
import Lab3DScene from '../../components/Lab3DScene'
import Lab3DResultModal from '../../components/Lab3DResultModal'
import '../../styles/lab3d.css'

const LEVEL_LABEL = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }
const LEVEL_COLOR = { high: '#ff5252', medium: '#ffb74d', low: '#4fc3f7', none: '#66bb6a' }

const FOCUS_LABEL = {
  beaker: '烧杯', burner: '酒精灯', reagent: '试剂瓶',
  tube: '试管架', ppe: '防护用品', burette: '滴定管',
}

// 每个步骤对应一组「器材操作」，学生点击器材后弹出该步能做的操作
// action 对应后端 _behavior_from_params 的分支
const STEP_ACTIONS = {
  set_ppe: [
    { label: '穿戴完整防护', action: 'set_ppe', params: { ppe_gown: true, ppe_goggles: true, ppe_gloves: true } },
    { label: '只穿实验服', action: 'set_ppe', params: { ppe_gown: true, ppe_goggles: false, ppe_gloves: false } },
    { label: '日常衣服直接上', action: 'set_ppe', params: { ppe_gown: false } },
  ],
  take_reagent: [
    { label: '酸入水 + 搅拌', action: 'take_reagent', params: { dilution_order: 'acid_to_water', stirring: true } },
    { label: '水入酸', action: 'take_reagent', params: { dilution_order: 'water_to_acid' } },
    { label: '量筒混合不搅拌', action: 'take_reagent', params: { dilution_order: 'acid_to_water', stirring: false } },
  ],
  heat_tube: [
    { label: '少装液 + 预热 + 外焰', action: 'heat_tube', params: { tube_fill_ratio: 0.25, flame_size: 'medium', preheat: true, tube_direction: 'away' } },
    { label: '满装液 + 大火直烧', action: 'heat_tube', params: { tube_fill_ratio: 0.8, flame_size: 'large', preheat: false, tube_direction: 'away' } },
    { label: '管口朝向自己', action: 'heat_tube', params: { tube_fill_ratio: 0.3, flame_size: 'medium', preheat: true, tube_direction: 'self' } },
  ],
  extinguish: [
    { label: '灯帽盖灭并确认', action: 'extinguish', params: { extinguish_method: 'cap' } },
    { label: '用嘴吹灭', action: 'extinguish', params: { extinguish_method: 'blow' } },
    { label: '放着不管直接走', action: 'extinguish', params: { extinguish_method: 'leave' } },
  ],
  waste: [
    { label: '中和后倒废液桶', action: 'waste', params: { waste_method: 'proper' } },
    { label: '全倒下水道', action: 'waste', params: { waste_method: 'drain' } },
    { label: '倒回原瓶', action: 'waste', params: { waste_method: 'back_to_bottle' } },
  ],
}

// 器材 key → 该器材对应的操作类别（点器材时弹哪组操作）
const FOCUS_STAGE = {
  ppe: 'set_ppe', beaker: 'take_reagent', reagent: 'take_reagent',
  burner: 'extinguish', tube: 'heat_tube', burette: 'take_reagent',
}

function inferFocus(text = '') {
  if (/PPE|护目镜|实验服|手套|防护/.test(text)) return 'ppe'
  if (/滴定管|润洗|赶气泡|读数/.test(text)) return 'burette'
  if (/试管|管口|装液/.test(text)) return 'tube'
  if (/酒精灯|灯帽|吹灭|加热|预热/.test(text)) return 'burner'
  if (/浓硫酸|试剂|取用|倾倒/.test(text)) return 'reagent'
  if (/烧杯|稀释|溶解|定容/.test(text)) return 'beaker'
  return ''
}

function inferEffect(level, consequence = '') {
  const t = consequence || ''
  if (/炸裂|爆裂|碎裂|碎片/.test(t)) return 'crack'
  if (/起火|着火|燃烧|引燃/.test(t)) return 'fire'
  if (/喷溅|飞溅|溅出|灼伤|腐蚀/.test(t)) return 'splash'
  if (/暴沸|沸腾|局部过热/.test(t)) return 'boil'
  if (level === 'high') return 'splash'
  if (level === 'medium') return 'boil'
  return 'none'
}

// 默认参数（学生可用滑块实时调节）
const DEFAULT_PARAMS = {
  reagent_volume: 20,
  tube_fill_ratio: 0.3,
  flame_size: 'small',
  ppe_gown: false,
  ppe_goggles: false,
  ppe_gloves: false,
  dilution_order: 'acid_to_water',
  stirring: true,
  preheat: true,
  tube_direction: 'away',
  extinguish_method: 'cap',
  waste_method: 'proper',
}

// 滑块定义：不同实验阶段显示不同的控制项
const SLIDER_DEFS = {
  reagent_volume: { label: '试剂用量', min: 5, max: 50, step: 5, unit: 'mL', kind: 'range' },
  tube_fill_ratio: { label: '试管装液', min: 0.1, max: 0.9, step: 0.05, unit: '', kind: 'ratio' },
  flame_size: { label: '火焰大小', options: [['off', '熄'], ['small', '小'], ['medium', '中'], ['large', '大']], kind: 'choice' },
}

export default function Lab3D() {
  const [scenes, setScenes] = useState([])
  const [sceneId, setSceneId] = useState('')
  const [steps, setSteps] = useState([])
  const [stepIndex, setStepIndex] = useState(0)
  const [params, setParams] = useState(DEFAULT_PARAMS)
  const [result, setResult] = useState(null)
  const [aiCard, setAiCard] = useState(null) // {title, advice, reason, mustWarn}
  const [effect, setEffect] = useState('none')
  const [loading, setLoading] = useState(false)
  const [guiding, setGuiding] = useState(false)
  const [error, setError] = useState('')
  const [bubble, setBubble] = useState(null)
  const [history, setHistory] = useState([])
  const [started, setStarted] = useState(false)
  const [showResult, setShowResult] = useState(false) // 后果演示大浮层
  const [predict, setPredict] = useState(null) // 预判式试错：{ action, label }
  const { speak } = useDigitalHumanStore()
  const effectTimer = useRef(null)
  const viewportRef = useRef(null)

  // 拉取实验列表
  useEffect(() => {
    listScenes().then((d) => {
      const list = asList(d)
      setScenes(list)
      if (list.length) setSceneId((cur) => cur || list[0].scene_code)
    }).catch((e) => setError(e.message))
  }, [])

  // 切换实验 → 拉取步骤、重置状态
  useEffect(() => {
    if (!sceneId) return
    getSceneSteps(sceneId).then((d) => {
      setSteps((d && d.steps) || asList(d))
      setStepIndex(0)
      setParams(DEFAULT_PARAMS)
      setResult(null)
      setAiCard(null)
      setEffect('none')
      setBubble(null)
      setHistory([])
      setStarted(false)
      setShowResult(false)
    }).catch((e) => setError(e.message))
  }, [sceneId])

  useEffect(() => () => clearTimeout(effectTimer.current), [])

  const step = steps[stepIndex]
  const focus = useMemo(() => inferFocus((step?.step_text || '') + (step?.step_title || '')), [step])
  const stage = focus ? FOCUS_STAGE[focus] : null

  const setParam = (key, value) => setParams((p) => ({ ...p, [key]: value }))

  // 点击 3D 器材 → 弹出该器材在当前阶段可做的操作
  const onPickEquipment = useCallback((key, pos) => {
    const st = FOCUS_STAGE[key]
    if (!st || !STEP_ACTIONS[st]) {
      speak(`这是${FOCUS_LABEL[key] || key}，先看看这一步要做什么。`, { ms: 4500 })
      return
    }
    const rect = viewportRef.current?.getBoundingClientRect()
    const rawX = pos && rect ? pos.x - rect.left : (rect ? rect.width / 2 : 200)
    const rawY = pos && rect ? pos.y - rect.top : (rect ? rect.height / 2 : 200)
    const width = rect ? rect.width : 400
    const height = rect ? rect.height : 400
    setBubble({
      key,
      x: Math.max(130, Math.min(width - 130, rawX)),
      y: Math.max(90, Math.min(height - 130, rawY)),
      stage: st,
      actions: STEP_ACTIONS[st],
    })
    setStarted(true)
    speak(`点击了${FOCUS_LABEL[key] || key}，选一个操作试试。`, { ms: 4000 })
  }, [speak])

  // 预判式试错 ①：学生点操作后先不执行，让他预判后果
  const askPredict = useCallback((action) => {
    if (!action || loading) return
    setBubble(null)
    setResult(null)
    setAiCard(null)
    setPredict({ action, label: action.label })
    speak('先别急着动手——你觉得这样做会发生什么？选一个你的预判，我们再揭晓。', { expression: 'focus' })
  }, [loading, speak])

  // 预判级别 → 对应的风险等级（用于对比对错）
  const PREDICT_LEVEL = { safe: ['none', 'low'], warn: ['medium'], danger: ['high'] }
  const PREDICT_LABEL = { safe: '安全 / 没问题', warn: '有风险，需要小心', danger: '高危，会出事故' }

  // 预判式试错 ②：学生选完预判，立即执行并揭晓对错
  const runAction = useCallback(async (prediction) => {
    const action = predict?.action
    if (!action || loading) return
    setLoading(true)
    setError('')
    setPredict(null)
    const mergedParams = { ...params, ...(action.params || {}) }
    if (action.params) setParams(mergedParams)
    try {
      // 快速判定（后端已跳过 LLM，毫秒级返回）
      const res = await evaluateLab3D({
        scene_id: sceneId,
        step_index: stepIndex,
        action: action.action,
        params: mergedParams,
        history,
      })
      const predictedLevels = PREDICT_LEVEL[prediction] || []
      const correct = predictedLevels.includes(res.level)
      setResult({ ...res, prediction, predictCorrect: correct, predictLabel: PREDICT_LABEL[prediction] })
      setAiCard(res.reminder)
      setHistory((h) => [...h, res.behavior || action.label])

      const fx = inferEffect(res.level, res.consequence)
      setEffect(fx)
      clearTimeout(effectTimer.current)
      effectTimer.current = setTimeout(() => setEffect('none'), 4200)

      // 选择操作后弹出大的 3D 后果演示窗
      setShowResult(true)

      // 数字人旁白：先点评预判，再给规则引擎结论
      const judge = correct ? '你判断对了。' : '这次预判偏了，记住这个后果。'
      speak(judge + (res.reminder?.speak || ''), { expression: res.reminder?.must_warn ? 'alert' : 'calm' })
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [predict, loading, params, sceneId, stepIndex, history, speak])

  // 「我该怎么办」→ AI 引导
  const askGuide = useCallback(async () => {
    if (guiding) return
    setGuiding(true)
    setError('')
    try {
      const g = await guideLab3D({ scene_id: sceneId, step_index: stepIndex, params, question: '下一步怎么做' })
      setAiCard({ title: g.title, advice: g.suggestion || g.hint || g.speak, reason: g.hint, mustWarn: false, isGuide: true })
      setResult(null)
      speak(g.speak, { expression: 'focus' })
    } catch (e) {
      setError(e.message)
    } finally {
      setGuiding(false)
    }
  }, [guiding, sceneId, stepIndex, params, speak])

  const nextStep = () => {
    setResult(null); setAiCard(null); setEffect('none'); setBubble(null)
    setStepIndex((i) => Math.min(i + 1, steps.length - 1))
  }

  const restart = () => {
    setStepIndex(0); setParams(DEFAULT_PARAMS); setResult(null); setAiCard(null)
    setEffect('none'); setBubble(null); setHistory([]); setStarted(false); setShowResult(false)
  }

  const sceneName = scenes.find((s) => s.scene_code === sceneId)?.name || '实验'

  return (
    <div className="lab3d">
      {/* 步骤1：确定做什么实验 */}
      <div className="lab3d__setup">
        <span className="lab3d__setup-label">① 选择实验</span>
        <div className="lab3d__scenes">
          {scenes.map((s) => (
            <button key={s.scene_code} type="button"
              className={`lab3d__scene${sceneId === s.scene_code ? ' lab3d__scene--active' : ''}`}
              onClick={() => setSceneId(s.scene_code)}>
              {s.name || s.scene_code}
            </button>
          ))}
        </div>
        <button type="button" className="lab3d__reset" onClick={restart}>↻ 重新开始</button>
      </div>

      {error && <div className="lab3d__error">{error}</div>}

      <div className="lab3d__main">
        {/* 3D 视口：点击器材操作，参数实时驱动场景 */}
        <div className="lab3d__viewport" ref={viewportRef}>
          <Lab3DScene focus={focus} effect={effect} sceneKey={sceneId} params={params} onPick={onPickEquipment} />
          <div className="lab3d__viewtag">🧪 {sceneName}</div>
          <div className="lab3d__hint">🖱️ 拖动旋转 · 滚轮缩放 · 点击器材操作</div>
          {effect !== 'none' && (
            <div className="lab3d__effect-tag" style={{ borderColor: LEVEL_COLOR[result?.level] || '#ff5252' }}>
              {result?.level === 'high' ? '⚠️ 危险后果演示' : '⚡ 风险演示'}
            </div>
          )}

          {/* 器材旁操作气泡 */}
          {bubble && (
            <div className="lab3d__bubble" style={{ left: bubble.x, top: bubble.y }}>
              <div className="lab3d__bubble-head">
                <span>{FOCUS_LABEL[bubble.key] || bubble.key} · 选一个操作</span>
                <button type="button" className="lab3d__bubble-x" onClick={() => setBubble(null)}>×</button>
              </div>
              {bubble.actions.map((a, i) => (
                <button type="button" key={i} className="lab3d__bubble-opt" disabled={loading} onClick={() => askPredict(a)}>
                  {a.label}
                </button>
              ))}
            </div>
          )}

          {/* 预判式试错：先猜后果，再揭晓 */}
          {predict && (
            <div className="lab3d_predict">
              <div className="lab3d_predict-head">
                <span className="lab3d_predict-q">🤔 先预判：这样做会发生什么？</span>
                <button type="button" className="lab3d__bubble-x" onClick={() => setPredict(null)}>×</button>
              </div>
              <div className="lab3d_predict-action">你选的操作：{predict.label}</div>
              <div className="lab3d_predict-options">
                <button type="button" className="lab3d_predict-opt lab3d_predict-opt--safe" onClick={() => runAction('safe')}>✅ 安全，没问题</button>
                <button type="button" className="lab3d_predict-opt lab3d_predict-opt--warn" onClick={() => runAction('warn')}>⚠️ 有风险，要小心</button>
                <button type="button" className="lab3d_predict-opt lab3d_predict-opt--danger" onClick={() => runAction('danger')}>🚨 高危，会出事故</button>
              </div>
            </div>
          )}
        </div>

        {/* 右侧：步骤 + 参数控制 + AI 浮层 */}
        <div className="lab3d__panel">
          {!steps.length ? (
            <div className="lab3d__empty">正在加载实验步骤…</div>
          ) : (
            <>
              <div className="lab3d__progress">
                第 {stepIndex + 1} / {steps.length} 步
                <div className="lab3d__bar"><div style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }} /></div>
              </div>
              <h3 className="lab3d__title">{step.step_title}</h3>
              <p className="lab3d__desc">{step.step_text}</p>

              {/* 步骤2：参数控制（滑块实时调节） */}
              <div className="lab3d__controls">
                <div className="lab3d__controls-title">② 调节参数（场景实时变化）· 当前步骤：{stage || '观察'}</div>
                {Object.entries(SLIDER_DEFS).map(([key, def]) => (
                  <div className="lab3d__control" key={key}>
                    <span className="lab3d__control-label">{def.label}</span>
                    {def.kind === 'choice' ? (
                      <div className="lab3d__choice">
                        {def.options.map(([val, text]) => (
                          <button type="button" key={val}
                            className={`lab3d__choice-btn${params[key] === val ? ' lab3d__choice-btn--on' : ''}`}
                            onClick={() => setParam(key, val)}>{text}</button>
                        ))}
                      </div>
                    ) : (
                      <div className="lab3d__range-row">
                        <input type="range" min={def.min} max={def.max} step={def.step}
                          value={params[key]} onChange={(e) => setParam(key, Number(e.target.value))} />
                        <span className="lab3d__range-val">
                          {def.kind === 'ratio' ? `${Math.round(params[key] * 100)}%` : `${params[key]}${def.unit}`}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* 执行当前步骤操作（用当前参数） */}
              {stage && STEP_ACTIONS[stage] && (
                <button type="button" className="lab3d__execute" disabled={loading} onClick={() => askPredict(STEP_ACTIONS[stage][0])}>
                  ▶ 使用当前参数执行本步
                </button>
              )}

              {/* AI 引导按钮 */}
              <button type="button" className="lab3d__ask" disabled={guiding} onClick={askGuide}>
                ❓ {guiding ? 'AI 正在思考…' : '我不知道下一步该怎么办'}
              </button>

              {loading && <div className="lab3d__thinking">🔍 规则引擎正在分析这一步的风险…</div>}

              {/* 判定结果 */}
              {result && (
                <div className="lab3d__result" style={{ borderColor: LEVEL_COLOR[result.level] }}>
                  <div className="lab3d__result-head">
                    <span style={{ color: LEVEL_COLOR[result.level] }}>{LEVEL_LABEL[result.level]}</span>
                    <span className="lab3d__score">风险分 {result.risk_score}</span>
                  </div>
                  {result.predictLabel && (
                    <div className={`lab3d_predict-result${result.predictCorrect ? ' lab3d_predict-result--ok' : ''}`}>
                      {result.predictCorrect ? '✓' : '✗'} 你的预判「{result.predictLabel}」{result.predictCorrect ? '正确' : '与实际不符'}
                    </div>
                  )}
                  <p className="lab3d__behavior">执行：{result.behavior}</p>
                  {result.consequence && <p className="lab3d__consequence">⚠️ {result.consequence}</p>}
                  {stepIndex < steps.length - 1 && (
                    <button type="button" className="lab3d__next" onClick={nextStep}>下一步 →</button>
                  )}
                  {stepIndex === steps.length - 1 && (
                    <button type="button" className="lab3d__next" onClick={restart}>重新演练 ↻</button>
                  )}
                </div>
              )}

              {/* AI 纠错 / 引导浮层卡片 */}
              {aiCard && (
                <div className={`lab3d__ai-card${aiCard.mustWarn ? ' lab3d__ai-card--warn' : ''}${aiCard.isGuide ? ' lab3d__ai-card--guide' : ''}`}>
                  <div className="lab3d__ai-head">{aiCard.mustWarn ? '⚠️' : '💡'} {aiCard.title}</div>
                  <p className="lab3d__ai-advice">{aiCard.advice}</p>
                  {aiCard.reason && <p className="lab3d__ai-reason">原因：{aiCard.reason}</p>}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* 选择操作后弹出的 3D 后果演示大浮层 */}
      {showResult && result && (
        <Lab3DResultModal
          result={result}
          effect={effect}
          onClose={() => setShowResult(false)}
        />
      )}
    </div>
  )
}
