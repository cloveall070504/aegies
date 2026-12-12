import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { asList } from '../../api/client'
import { listScenes, getSceneSteps } from '../../api/scenes'
import { simulateStep } from '../../api/index'
import useDigitalHumanStore from '../../store/digitalHumanStore'
import Lab3DScene from '../../components/Lab3DScene'
import '../../styles/lab3d.css'

const LEVEL_LABEL = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }
const LEVEL_COLOR = { high: '#ff5252', medium: '#ffb74d', low: '#4fc3f7', none: '#66bb6a' }

// 器材 key → 步骤高亮关键词（用于在步骤文本里判断该高亮哪件器材）
const FOCUS_HINTS = {
  ppe: ['PPE', '护目镜', '实验服', '手套', '防护'],
  beaker: ['烧杯', '稀释', '溶解', '定容', '溶液'],
  burner: ['酒精灯', '加热', '预热', '外焰', '熄灭'],
  reagent: ['浓硫酸', '试剂', '取用', '倾倒', '滴定液'],
  tube: ['试管', '装液', '管口'],
  burette: ['滴定管', '润洗', '装液', '气泡', '读数', '滴定'],
}

// 根据当前步骤文本推断高亮器材
function inferFocus(text = '') {
  if (/PPE|护目镜|实验服|手套|防护/.test(text)) return 'ppe'
  if (/滴定管|润洗|赶气泡|读数/.test(text)) return 'burette'
  if (/试管|管口|装液/.test(text)) return 'tube'
  if (/酒精灯|加热|预热|外焰|熄灭/.test(text)) return 'burner'
  if (/浓硫酸|试剂|取用|倾倒/.test(text)) return 'reagent'
  if (/烧杯|稀释|溶解|定容/.test(text)) return 'beaker'
  return ''
}

// 根据后果文本 + 等级推断播放哪种 3D 动画
function inferEffect(level, consequence = '') {
  const t = consequence || ''
  if (/炸裂|爆裂|碎裂|碎片/.test(t)) return 'crack'
  if (/起火|着火|燃烧|引燃|着火/.test(t)) return 'fire'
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
  const [started, setStarted] = useState(false)
  const { speak } = useDigitalHumanStore()
  const effectTimer = useRef(null)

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
      setStarted(false)
    }).catch((e) => setError(e.message))
  }, [sceneId])

  useEffect(() => () => clearTimeout(effectTimer.current), [])

  const step = steps[stepIndex]
  const focus = useMemo(() => inferFocus((step?.step_text || '') + (step?.step_title || '')), [step])

  // 学生选择一个操作 → 走规则引擎判定
  const pickOption = useCallback(async (opt) => {
    if (!opt || loading) return
    setLoading(true)
    setError('')
    const behavior = opt.label || opt.text || ''
    try {
      const res = await simulateStep(behavior, sceneId, history)
      setResult(res)
      setHistory((h) => [...h, behavior])

      // 播放 3D 后果动画（仅危险时），4 秒后复位
      const fx = inferEffect(res.level, res.consequence)
      setEffect(fx)
      clearTimeout(effectTimer.current)
      effectTimer.current = setTimeout(() => setEffect('none'), 4200)

      // 数字人旁白：优先用 actor_reply，否则用后果文案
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
    setStepIndex((i) => Math.min(i + 1, steps.length - 1))
  }

  const restart = () => {
    setStepIndex(0)
    setHistory([])
    setResult(null)
    setEffect('none')
    setStarted(true)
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
        {/* 3D 视口 */}
        <div className="lab3d__viewport">
          <Lab3DScene
            focus={focus}
            effect={effect}
            sceneKey={sceneId}
            onPick={(key) => {
              // 点击器材：定位到高亮该器材的步骤，并提示学生选择对应操作
              const idx = steps.findIndex((s) => inferFocus((s.step_text || '') + (s.step_title || '')) === key)
              if (idx >= 0) {
                setStepIndex(idx)
                setResult(null)
                setEffect('none')
              }
              speak(`这是${FOCUS_LABEL[key] || key}，请在右侧选择你的操作。`, { ms: 5000 })
            }}
          />
          <div className="lab3d__hint">🖱️ 拖动旋转 · 滚轮缩放 · 点击器材</div>
          {effect !== 'none' && (
            <div className="lab3d__effect-tag" style={{ borderColor: LEVEL_COLOR[result?.level] || '#ff5252' }}>
              {result?.level === 'high' ? '⚠️ 危险后果演示' : '⚡ 风险演示'}
            </div>
          )}
        </div>

        {/* 步骤与选项面板 */}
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
                <button type="button" className="lab3d__start" onClick={() => setStarted(true)}>
                  进入实验室 →
                </button>
              )}

              {started && (
                <div className="lab3d__options">
                  {(step.options || []).map((opt, i) => (
                    <button
                      type="button"
                      key={i}
                      className="lab3d__option"
                      disabled={loading}
                      onClick={() => pickOption(opt)}
                    >
                      <span className="lab3d__option-tag">{String.fromCharCode(65 + i)}</span>
                      <span>{opt.label || opt.text}</span>
                    </button>
                  ))}
                  {loading && <div className="lab3d__thinking">🔍 规则引擎正在分析这一步的风险…</div>}
                </div>
              )}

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

const FOCUS_LABEL = {
  beaker: '烧杯', burner: '酒精灯', reagent: '试剂瓶',
  tube: '试管架', ppe: '防护用品', burette: '滴定管',
}
