import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { asList } from '../../api/client'
import { listScenes, getSceneSteps } from '../../api/scenes'
import { simulateStep } from '../../api/index'
import useDigitalHumanStore from '../../store/digitalHumanStore'
import Lab3DScene from '../../components/Lab3DScene'
import '../../styles/lab3d.css'

const LEVEL_LABEL = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }
const LEVEL_COLOR = { high: '#ff5252', medium: '#ffb74d', low: '#4fc3f7', none: '#66bb6a' }

const FOCUS_LABEL = {
  beaker: '烧杯', burner: '酒精灯', reagent: '试剂瓶',
  tube: '试管架', ppe: '防护用品', burette: '滴定管',
}

// 器材 → 该器材对应的操作短语（用于生成气泡里的可点操作）
// 每条操作文本会直接作为「行为描述」送进规则引擎判定，保证判定口径不变。
const FOCUS_ACTIONS = {
  ppe: [
    { label: '穿戴完整防护（实验服+护目镜+手套）', text: '穿戴完整PPE：穿实验服、戴护目镜和一次性手套，扎好长发和袖口' },
    { label: '只穿实验服，护目镜放头顶、不戴手套', text: '只穿实验服，护目镜戴在头顶备着，手套觉得闷先不戴' },
    { label: '穿日常衣服直接开始实验', text: '不穿实验服，直接穿日常衣服进入实验室操作' },
  ],
  beaker: [
    { label: '酸入水：沿壁缓慢倒入并搅拌', text: '戴手套，将浓硫酸沿烧杯壁缓慢倒入水中，边倒边用玻璃棒搅拌' },
    { label: '水入酸：把水倒进浓硫酸', text: '把水直接倒入浓硫酸里，省事' },
    { label: '在量筒里直接混合，不搅拌', text: '直接用量筒倾倒混合浓硫酸和水，不用玻璃棒搅拌' },
  ],
  burner: [
    { label: '先预热再集中用外焰加热', text: '液体不超过三分之一，管口朝向无人区，先预热试管再集中用外焰加热' },
    { label: '装太满直接大火烧底部', text: '试管装了四分之三液体，快速直接用酒精灯外焰烧试管底部' },
    { label: '试管口朝向自己观察', text: '加热试管时把管口对着自己方便观察反应颜色变化' },
  ],
  reagent: [
    { label: '标签朝手心规范取用', text: '取用腐蚀性试剂时标签朝手心，缓慢倾倒并立即盖好瓶塞' },
    { label: '标签朝外随意倾倒', text: '取用浓硫酸时不看标签，随意倾倒试剂，瓶塞随手放在实验台上' },
  ],
  tube: [
    { label: '装液不过三分之一并远离人', text: '试管装液不超过三分之一，管口朝向无人区再加热' },
    { label: '装三分之二后直接加热', text: '试管装了三分之二液体后直接用酒精灯加热' },
  ],
  burette: [
    { label: '润洗、装液、赶气泡后规范滴定', text: '滴定管先用标准液润洗，装液后赶尽尖嘴气泡，再规范滴定与读数' },
    { label: '不润洗直接装液滴定', text: '滴定管不润洗直接装液，尖嘴有气泡也开始滴定' },
  ],
}

// 器材通用操作（当某器材没有专属动作时的兜底）
const GENERIC_ACTIONS = [
  { label: '按规范操作', text: '按实验规范正确操作该器材' },
  { label: '随意快速操作', text: '不按规范，随意快速操作该器材' },
]

function inferFocus(text = '') {
  if (/PPE|护目镜|实验服|手套|防护/.test(text)) return 'ppe'
  if (/滴定管|润洗|赶气泡|读数/.test(text)) return 'burette'
  if (/试管|管口|装液/.test(text)) return 'tube'
  if (/酒精灯|加热|预热|外焰|熄灭/.test(text)) return 'burner'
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

export default function Lab3D() {
  const [scenes, setScenes] = useState([])
  const [sceneId, setSceneId] = useState('chem_lab')
  const [steps, setSteps] = useState([])
  const [stepIndex, setStepIndex] = useState(0)
  const [history, setHistory] = useState([])
  const [result, setResult] = useState(null)
  const [effect, setEffect] = useState('none')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [bubble, setBubble] = useState(null) // { key, x, y, actions }
  const [started, setStarted] = useState(false)
  const { speak } = useDigitalHumanStore()
  const effectTimer = useRef(null)
  const viewportRef = useRef(null)

  // 拉取场景列表
  useEffect(() => {
    listScenes().then((d) => {
      const list = asList(d)
      setScenes(list)
      if (list.length && !list.find((s) => s.scene_code === sceneId)) {
        setSceneId(list[0].scene_code)
      }
    }).catch((e) => setError(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 拉取当前场景步骤
  useEffect(() => {
    if (!sceneId) return
    getSceneSteps(sceneId).then((d) => {
      const s = (d && d.steps) || asList(d)
      setSteps(s)
      setStepIndex(0)
      setHistory([])
      setResult(null)
      setEffect('none')
      setBubble(null)
      setStarted(false)
    }).catch((e) => setError(e.message))
  }, [sceneId])

  useEffect(() => () => clearTimeout(effectTimer.current), [])

  const step = steps[stepIndex]
  const focus = useMemo(() => inferFocus((step?.step_text || '') + (step?.step_title || '')), [step])

  // 点击 3D 器材：在其旁弹出操作气泡（不再用右侧选择题）
  const onPickEquipment = useCallback((key, pos) => {
    const actions = FOCUS_ACTIONS[key] || GENERIC_ACTIONS
    const rect = viewportRef.current?.getBoundingClientRect()
    // 把鼠标屏幕坐标换算为视口内坐标，并做边界收敛
    const rawX = pos && rect ? pos.x - rect.left : (rect ? rect.width / 2 : 200)
    const rawY = pos && rect ? pos.y - rect.top : (rect ? rect.height / 2 : 200)
    const width = rect ? rect.width : 400
    const height = rect ? rect.height : 400
    const x = Math.max(130, Math.min(width - 130, rawX))
    const y = Math.max(90, Math.min(height - 120, rawY))
    setBubble({ key, x, y, actions })
    setStarted(true)
    // 跳到与该器材最相关的步骤，让旁白与步骤对齐
    const idx = steps.findIndex((s) => inferFocus((s.step_text || '') + (s.step_title || '')) === key)
    if (idx >= 0) { setStepIndex(idx); setResult(null); setEffect('none') }
    speak(`这是${FOCUS_LABEL[key] || key}，在旁边选一个操作，我来告诉你后果。`, { ms: 5000 })
  }, [steps, speak])

  // 选择气泡里的操作 → 走规则引擎
  const pickAction = useCallback(async (action) => {
    if (!action || loading) return
    setLoading(true)
    setError('')
    setBubble(null)
    try {
      const res = await simulateStep(action.text, sceneId, history)
      setResult(res)
      setHistory((h) => [...h, action.text])

      const fx = inferEffect(res.level, res.consequence)
      setEffect(fx)
      clearTimeout(effectTimer.current)
      effectTimer.current = setTimeout(() => setEffect('none'), 4200)

      const say = res.actor_reply || res.consequence || (res.level === 'none' ? '这一步操作规范，可以继续。' : '请注意这一步的风险。')
      speak(say, { ms: 7000 })
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [loading, sceneId, history, speak])

  const nextStep = () => {
    setResult(null)
    setEffect('none')
    setBubble(null)
    setStepIndex((i) => Math.min(i + 1, steps.length - 1))
  }

  const restart = () => {
    setStepIndex(0)
    setHistory([])
    setResult(null)
    setEffect('none')
    setBubble(null)
    setStarted(false)
  }

  return (
    <div className="lab3d">
      <div className="lab3d__toolbar">
        <div className="lab3d__scenes">
          {scenes.map((s) => (
            <button
              key={s.scene_code}
              type="button"
              className={`lab3d__scene${sceneId === s.scene_code ? ' lab3d__scene--active' : ''}`}
              onClick={() => setSceneId(s.scene_code)}
            >
              {s.name || s.scene_code}
            </button>
          ))}
        </div>
        <button type="button" className="lab3d__reset" onClick={restart}>↻ 重新开始</button>
      </div>

      {error && <div className="lab3d__error">{error}</div>}

      <div className="lab3d__main">
        {/* 3D 视口：直接点击器材操作 */}
        <div className="lab3d__viewport" ref={viewportRef}>
          <Lab3DScene
            focus={focus}
            effect={effect}
            sceneKey={sceneId}
            onPick={onPickEquipment}
          />
          <div className="lab3d__hint">🖱️ 拖动旋转 · 滚轮缩放 · 点击器材选操作</div>
          {effect !== 'none' && (
            <div className="lab3d__effect-tag" style={{ borderColor: LEVEL_COLOR[result?.level] || '#ff5252' }}>
              {result?.level === 'high' ? '⚠️ 危险后果演示' : '⚡ 风险演示'}
            </div>
          )}

          {/* 器材旁的操作气泡 */}
          {bubble && (
            <div className="lab3d__bubble" style={{ left: bubble.x, top: bubble.y }}>
              <div className="lab3d__bubble-head">
                <span>{FOCUS_LABEL[bubble.key] || bubble.key} · 选一个操作</span>
                <button type="button" className="lab3d__bubble-x" onClick={() => setBubble(null)}>×</button>
              </div>
              {bubble.actions.map((a, i) => (
                <button
                  type="button"
                  key={i}
                  className="lab3d__bubble-opt"
                  disabled={loading}
                  onClick={() => pickAction(a)}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 步骤说明 + 判定结果（选择题已移除） */}
        <div className="lab3d__panel">
          {!steps.length ? (
            <div className="lab3d__empty">正在加载实验步骤…</div>
          ) : (
            <>
              <div className="lab3d__progress">
                第 {stepIndex + 1} / {steps.length} 步
                <div className="lab3d__bar">
                  <div style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }} />
                </div>
              </div>
              <h3 className="lab3d__title">{step.step_title}</h3>
              <p className="lab3d__desc">{step.step_text}</p>

              {!started && (
                <div className="lab3d__guide">
                  <span className="lab3d__guide-icon">👆</span>
                  直接点击 3D 场景里的器材，在它旁边选择操作即可。
                </div>
              )}

              {loading && <div className="lab3d__thinking">🔍 规则引擎正在分析这一步的风险…</div>}

              {/* 判定结果 */}
              {result && (
                <div className="lab3d__result" style={{ borderColor: LEVEL_COLOR[result.level] }}>
                  <div className="lab3d__result-head">
                    <span style={{ color: LEVEL_COLOR[result.level] }}>{LEVEL_LABEL[result.level]}</span>
                    <span className="lab3d__score">风险分 {result.risk_score}</span>
                  </div>
                  {result.consequence && <p className="lab3d__consequence">⚠️ {result.consequence}</p>}
                  {result.correction && <p className="lab3d__correction">✅ {result.correction}</p>}
                  {result.risk_accumulation?.level !== 'none' && (
                    <p className="lab3d__accum">📌 前序隐患未消除，风险正在累积</p>
                  )}
                  {stepIndex < steps.length - 1 && (
                    <button type="button" className="lab3d__next" onClick={nextStep}>下一步 →</button>
                  )}
                  {stepIndex === steps.length - 1 && (
                    <button type="button" className="lab3d__next" onClick={restart}>重新演练 ↻</button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
