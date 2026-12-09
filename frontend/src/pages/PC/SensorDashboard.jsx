import { useEffect, useState, useCallback, useRef } from 'react'
import { getSensorLatest, getSensorHistory } from '../../api'

// 传感器中文名 + 单位 + 图标 + 危险阈值
const SENSORS = [
  { key: 'temperature', label: '温度', unit: '℃', icon: '🌡️', danger: 80 },
  { key: 'flammable_gas', label: '可燃气体', unit: '%LEL', icon: '💨', danger: 10 },
  { key: 'flame', label: '火焰', unit: '', icon: '🔥', danger: 1 },
]

const LEVEL_LABEL = { high: '高危', medium: '中危', low: '低危', none: '正常' }
const LEVEL_COLOR = { high: 'var(--red)', medium: 'var(--yellow)', low: 'var(--green)', none: 'var(--green)' }

// 纯 SVG 折线图：数据 [{value, created_at}]
function HistoryChart({ data = [], unit = '', color = 'var(--accent-cyan)' }) {
  if (!data || data.length < 2) {
    return (
      <div className="sensor-chart-empty">数据不足，无法绘制曲线（上电后持续上报即可累积）</div>
    )
  }
  const W = 640
  const H = 180
  const PAD = 28
  const values = data.map((d) => d.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const stepX = (W - PAD * 2) / (data.length - 1)
  const pts = data.map((d, i) => {
    const x = PAD + i * stepX
    const y = H - PAD - ((d.value - min) / range) * (H - PAD * 2)
    return [x, y]
  })
  const path = pts.map((p, i) => (i === 0 ? `M ${p[0]} ${p[1]}` : `L ${p[0]} ${p[1]}`)).join(' ')
  const area = `${path} L ${pts[pts.length - 1][0]} ${H - PAD} L ${pts[0][0]} ${H - PAD} Z`

  return (
    <svg className="sensor-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id="sensorArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00e5ff" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#00e5ff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* 网格线 */}
      {[0, 0.5, 1].map((t) => (
        <line key={t} x1={PAD} x2={W - PAD} y1={PAD + t * (H - PAD * 2)} y2={PAD + t * (H - PAD * 2)} stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
      ))}
      {/* 面积填充 + 折线 */}
      <path d={area} fill="url(#sensorArea)" />
      <path d={path} fill="none" stroke="#00e5ff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {/* 数据点 */}
      {pts.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r="2.5" fill="#00e5ff" />
      ))}
      {/* 最大/最小值标注 */}
      <text x={PAD} y={PAD - 10} fontSize="10" fill="rgba(255,255,255,0.5)">峰值 {max}{unit}</text>
      <text x={PAD} y={H - PAD + 16} fontSize="10" fill="rgba(255,255,255,0.5)">谷值 {min}{unit}</text>
    </svg>
  )
}

export default function SensorDashboard() {
  const [latest, setLatest] = useState({})
  const [history, setHistory] = useState({})
  const [activeSensor, setActiveSensor] = useState('flame')
  const [error, setError] = useState('')
  const timerRef = useRef(null)

  const load = useCallback(async () => {
    try {
      const d = await getSensorLatest()
      setLatest(d || {})
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])

  const loadHistory = useCallback(async (sensor) => {
    try {
      const d = await getSensorHistory(sensor, 100)
      setHistory((prev) => ({ ...prev, [sensor]: d || [] }))
    } catch (_) {}
  }, [])

  useEffect(() => {
    load()
    loadHistory(activeSensor)
    timerRef.current = setInterval(load, 2000)  // 每 2 秒轮询最新值
    return () => clearInterval(timerRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load])

  const switchSensor = (key) => {
    setActiveSensor(key)
    if (!history[key]) loadHistory(key)
  }

  const active = SENSORS.find((s) => s.key === activeSensor)

  return (
    <div>
      <h1 className="page-title">传感器实时看板</h1>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, padding: '10px 14px', borderRadius: 12, background: 'rgba(59,130,246,0.1)', border: '1px solid #3b82f655' }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: '#fff', background: '#3b82f6', borderRadius: 999, padding: '4px 10px' }}>物联网</span>
        <span className="muted" style={{ fontSize: 13 }}>ESP32 传感器实时上报 · 每 2 秒自动刷新 · 火焰/气体/温度超标即告警</span>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}

      {/* 三张传感器卡片 */}
      <div className="stat-row" style={{ marginBottom: 20 }}>
        {SENSORS.map((s) => {
          const d = latest[s.key]
          const warn = d && d.must_warn
          return (
            <div
              key={s.key}
              className="card stat-card"
              onClick={() => switchSensor(s.key)}
              style={{
                cursor: 'pointer',
                border: warn ? '2px solid var(--red)' : activeSensor === s.key ? '2px solid var(--accent-cyan)' : undefined,
                background: warn ? 'rgba(225,29,72,0.12)' : undefined,
                transition: 'all 0.2s',
                position: 'relative',
              }}
            >
              {warn && (
                <div className="sensor-alarm">⚠ 告警</div>
              )}
              <div className="muted" style={{ fontSize: 13 }}>{s.icon} {s.label}</div>
              <div className="stat-num" style={{ color: warn ? 'var(--red)' : 'var(--text-1)' }}>
                {d ? d.value : '--'}{s.unit}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {d ? LEVEL_LABEL[d.level] || '正常' : '暂无数据'}
                {d && d.level !== 'none' && <span style={{ color: LEVEL_COLOR[d.level] }}> · {LEVEL_LABEL[d.level]}</span>}
              </div>
            </div>
          )
        })}
      </div>

      {/* 历史曲线 */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 className="section-title" style={{ margin: 0 }}>
            <span className="dot" />{active.icon} {active.label} 历史趋势
          </h3>
          <div className="segmented">
            {SENSORS.map((s) => (
              <button key={s.key} className={activeSensor === s.key ? 'active' : ''} onClick={() => switchSensor(s.key)}>
                {s.icon} {s.label}
              </button>
            ))}
          </div>
        </div>
        <HistoryChart data={history[activeSensor]} unit={active.unit} />
        <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
          曲线为最近 {history[activeSensor]?.length || 0} 条上报记录 · 危险阈值：{active.label} ≥ {active.danger}{active.unit}
        </div>
      </div>
    </div>
  )
}
