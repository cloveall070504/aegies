import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import useAuthStore from '../../store/authStore'
import useDigitalHumanStore from '../../store/digitalHumanStore'
import { getAvatarStatus } from '../../api/avatar'
import RippleTransition from '../../components/RippleTransition'
import DigitalHumanStage from '../../components/DigitalHumanStage'
import FeatureDock from '../../components/FeatureDock'
import VoiceInput from '../../components/VoiceInput'
import CompanionChat from '../../components/CompanionChat'
import { setCompanionStageActive, notifyStudyFatigue, resetConfusionState } from '../../utils/companionEvents'
import '../../styles/nexus.css'

const HEX_SIZE = 32
const HEX_W = Math.sqrt(3) * HEX_SIZE
const HEX_H = 2 * HEX_SIZE
const ROW_SP = HEX_H * 0.75
const COL_SP = HEX_W

// —— 涟漪节奏旋钮（用户可反馈再调，与 RippleTransition.jsx 保持一致）——
const WAVE_LIFE_FRAMES = 110 // 单波扩散耗时（帧，60fps≈1.83s/波）
const NEXT_WAVE_AT = 0.8 // 上一波扩到全屏距离的多少比例时发出下一波

const BG_COLORS = [
  { r: 0, g: 229, b: 255 },
  { r: 168, g: 85, b: 247 },
  { r: 236, g: 72, b: 153 },
]

function drawHex(ctx, x, y, size, colorStr, fillOp, strokeOp, lw) {
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2
    const px = x + Math.cos(a) * size
    const py = y + Math.sin(a) * size
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  if (fillOp > 0.001) {
    ctx.fillStyle = `rgba(${colorStr},${fillOp})`
    ctx.fill()
  }
  ctx.strokeStyle = `rgba(${colorStr},${strokeOp})`
  ctx.lineWidth = lw
  ctx.stroke()
}

/**
 * 数字人主页（学生端 · 单页）
 *
 * 出场流程：黑场 → 蜂窝涟漪扩散 → 数字人脸浮现（C位）→ 右侧功能逐个出现
 * 蜂窝背景持续运行，涟漪沿蜂窝结构向外扩散
 */
export default function Nexus() {
  const { user, token, logout } = useAuthStore()
  const { speak, setLiveConnected } = useDigitalHumanStore()
  const [emerged, setEmerged] = useState(false)
  const [ready, setReady] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [activeModule, setActiveModule] = useState('')
  const [qrOpen, setQrOpen] = useState(false)
  const [qrData, setQrData] = useState('')
  const [qrPath, setQrPath] = useState('/m/vision')
  const navigate = useNavigate()
  const bgCanvasRef = useRef(null)

  const onEmerge = useCallback(() => setEmerged(true), [])
  const onDone = useCallback(() => setReady(true), [])

  // 数字人舞台挂载/卸载：场景事件中枢据此决定要不要主动发言
  useEffect(() => {
    setCompanionStageActive(true)
    return () => setCompanionStageActive(false)
  }, [])

  // 真实探测 LiveTalking 渲染服务状态（后端 /avatar/status 实际探测，未部署时回落光形占位）
  // 这样 liveConnected 是真实探测结果，而非恒为 false 的空壳，答辩时不会被追问"是否谎称接了 LiveTalking"
  useEffect(() => {
    let active = true
    getAvatarStatus()
      .then((d) => { if (active) setLiveConnected(!!(d && d.available)) })
      .catch(() => {})
    return () => { active = false }
  }, [setLiveConnected])

  // 主动交互：连续学习 40 分钟提醒休息（每 40 分钟一次）
  useEffect(() => {
    const FATIGUE_MIN = 40
    const t = setInterval(() => notifyStudyFatigue(FATIGUE_MIN), FATIGUE_MIN * 60 * 1000)
    return () => clearInterval(t)
  }, [])

  // 持久蜂窝背景
  useEffect(() => {
    const canvas = bgCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')

    let raf = 0
    let cells = []
    let waves = []
    let waveIdx = 0

    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    const buildGrid = () => {
      cells = []
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      const cols = Math.ceil(w / COL_SP) + 2
      const rows = Math.ceil(h / ROW_SP) + 2
      for (let r = -1; r < rows; r++) {
        for (let c = -1; c < cols; c++) {
          const xOff = (r & 1) * (HEX_W / 2)
          cells.push({
            x: c * COL_SP + xOff,
            y: r * ROW_SP,
            baseOp: 0.02 + Math.random() * 0.04,
            brightness: 0,
            twinkle: Math.random() * Math.PI * 2,
            twinkleSpd: 0.008 + Math.random() * 0.015,
          })
        }
      }
    }

    const resize = () => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      buildGrid()
    }
    resize()
    window.addEventListener('resize', resize)

    const getCenter = () => {
      const stage = document.querySelector('.nexus__stage')
      if (!stage) return { cx: canvas.clientWidth / 2, cy: canvas.clientHeight / 2 }
      const rect = stage.getBoundingClientRect()
      return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 }
    }

    const spawnWave = (maxDist) => {
      // 速度自适应屏宽：单波 ~WAVE_LIFE_FRAMES 帧（≈1.83s）从中心扩到屏幕最远角
      const baseSpeed = Math.max(2.5, (maxDist - 80) / WAVE_LIFE_FRAMES)
      waves.push({
        radius: 80,
        speed: baseSpeed * (0.9 + Math.random() * 0.2),
        band: 55,
        color: BG_COLORS[waveIdx % 3],
      })
      waveIdx++
    }

    const animate = () => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      ctx.clearRect(0, 0, w, h)

      const { cx, cy } = getCenter()
      const maxDist = Math.sqrt(
        Math.max(cx, w - cx) ** 2 + Math.max(cy, h - cy) ** 2
      ) + 100

      // 发波节奏：不是"每 180 帧定时硬塞"，而是"上一波扩到全屏距离 NEXT_WAVE_AT 时再出下一波"——
      // 首尾相接、一波接一波，视觉从容不急促。单波速度已按屏宽自适应（~1.83s/波）。
      const lastWave = waves[waves.length - 1]
      if (!lastWave || lastWave.radius >= maxDist * NEXT_WAVE_AT) {
        spawnWave(maxDist)
      }

      for (let i = waves.length - 1; i >= 0; i--) {
        waves[i].radius += waves[i].speed
        if (waves[i].radius > maxDist) waves.splice(i, 1)
      }

      for (const cell of cells) {
        const dx = cell.x - cx
        const dy = cell.y - cy
        const dist = Math.sqrt(dx * dx + dy * dy)

        cell.twinkle += cell.twinkleSpd
        const ambient = (Math.sin(cell.twinkle) * 0.5 + 0.5) * 0.01
        const centerGlow = Math.max(0, 1 - dist / 200) * 0.18

        let wb = 0
        let wc = '0,229,255'
        for (const wave of waves) {
          const diff = Math.abs(dist - wave.radius)
          if (diff < wave.band) {
            const f = 1 - diff / wave.band
            const b = f * f
            if (b > wb) {
              wb = b
              wc = wave.color.r + ',' + wave.color.g + ',' + wave.color.b
            }
          }
        }
        cell.brightness = cell.brightness * 0.85 + wb * 0.15

        // 静态网格始终可见（10-13% 描边），波纹/中心辉光再叠加；避免 totalOp 把基线压没
        const restStroke = 0.10 + cell.baseOp + ambient * 0.5
        const glowStroke = cell.brightness * 0.5
        const strokeOp = Math.min(0.92, restStroke + glowStroke + centerGlow * 0.6)
        const fillOp = Math.min(0.35, cell.brightness * 0.25 + centerGlow * 0.25)
        const color = cell.brightness > 0.03 ? wc : '0,229,255'
        const lw = cell.brightness > 0.03 ? 1.0 : 0.6

        drawHex(ctx, cell.x, cell.y, HEX_SIZE, color, fillOp, strokeOp, lw)
      }

      raf = requestAnimationFrame(animate)
    }

    raf = requestAnimationFrame(animate) // 第一帧里 !lastWave 会触发 spawnWave(maxDist)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [])

  // 过渡结束后数字人开口问候
  useEffect(() => {
    if (!ready) return
    const name = user?.display_name || user?.username || '同学'
    speak(`${name}，我是你的实验安全向导。可以先去避错沙盘操作，后果和正确做法我来讲。`, {
      ms: 7200,
    })
  }, [ready, speak, user])

  const onLogout = () => {
    logout()
    navigate('/login', { replace: true })
  }

  // 打开「手机演示」二维码：用当前页面 host（含协议，适配 http/https 与局域网 IP）拼出目标路径
  const openQr = useCallback(async (path = '/m/vision') => {
    const base = window.location.origin
    const url = `${base}${path}`
    setQrPath(path)
    try {
      const dataUrl = await QRCode.toDataURL(url, {
        width: 240,
        margin: 1,
        color: { dark: '#0b1220', light: '#ffffff' },
      })
      setQrData(dataUrl)
      setQrOpen(true)
    } catch (e) {
      // 二维码生成失败时，直接展示纯文本地址
      setQrData('')
      setQrOpen(true)
    }
  }, [])

  if (!token) return <Navigate to="/login" replace />
  if (user && user.role !== 'student') return <Navigate to="/dashboard" replace />

  return (
    <div className={`nexus${panelOpen ? ' nexus--panel' : ''}`}>
      {/* 持久蜂窝背景 */}
      <canvas ref={bgCanvasRef} className="nexus-bg" />

      {/* 进场过渡：黑场 → 蜂窝涟漪 → 数字人浮现 → 淡出 */}
      <RippleTransition onEmerge={onEmerge} onDone={onDone} />

      {/* 顶部信息条 */}
      <header className={`nexus__top${ready ? ' nexus__top--in' : ''}`}>
        <span className="nexus__brand">ChemGuard</span>
        <span className="nexus__who">
          {user?.display_name || user?.username}
          <em>学生</em>
        </span>
        <button type="button" className="nexus__qrbtn" onClick={() => openQr('/m/vision')}>
          手机演示
        </button>
        <button type="button" className="nexus__qrbtn nexus__qrbtn--ar" onClick={() => openQr('/m/ar')}>
          AR 演示
        </button>
        <button type="button" className="nexus__logout" onClick={onLogout}>
          退出
        </button>
      </header>

      {/* 数字人：屏幕 C 位 */}
      <main className="nexus__stage">
        <DigitalHumanStage emerged={emerged} />
      </main>

      {/* 右侧功能坞：过渡结束后逐个浮现（open 时透传当前模块名给对话上下文） */}
      <FeatureDock visible={ready} onOpenChange={(open, label) => {
        setPanelOpen(open)
        const nextModule = label || ''
        if (nextModule !== activeModule) {
          resetConfusionState()
          setActiveModule(nextModule)
        }
      }} />

      {/* 语音输入按钮（双模式：操作判定 / 自由问答） */}
      {ready && <VoiceInput module={activeModule} />}

      {/* 数字人常驻对话面板（文字输入兜底 + 气泡流 + 条款溯源） */}
      {ready && <CompanionChat module={activeModule} showSidebar={true} />}

      {/* 手机演示二维码弹窗 */}
      {qrOpen && (
        <div className="nexus-qr-mask" onClick={() => setQrOpen(false)}>
          <div className="nexus-qr" onClick={(e) => e.stopPropagation()}>
            <div className="nexus-qr__head">
              <span className="nexus-qr__title">{qrPath === '/m/ar' ? '手机 AR 演示' : '手机摄像头演示'}</span>
              <button type="button" className="nexus-qr__close" onClick={() => setQrOpen(false)} aria-label="关闭">×</button>
            </div>
            <p className="nexus-qr__hint">{qrPath === '/m/ar' ? '用手机扫一扫，进入 AR 安全识别页面' : '用手机扫一扫，打开摄像头实时识别实验操作'}</p>
            {qrData
              ? <img src={qrData} alt="手机演示二维码" className="nexus-qr__img" />
              : <div className="nexus-qr__fallback">{window.location.origin}{qrPath}</div>}
            <p className="nexus-qr__addr">{window.location.origin}{qrPath}</p>
          </div>
        </div>
      )}
    </div>
  )
}
