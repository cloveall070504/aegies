import { useRef, useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import useAuthStore from '../../store/authStore'
import { visionCheckStream } from '../../api/coach'
import { notifyHighRisk } from '../../utils/companionEvents'
import '../../styles/mobile-vision.css'

const LEVEL_LABEL = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }

/**
 * 移动端摄像头纠错页（软硬件结合 · 方向② 视觉 + 方向④ 伪 AR）。
 *
 * 专为手机设计：全屏取景、后置摄像头优先、大按钮，方便现场用手机演示。
 * 链路与 PC 端一致：拍照 → base64 上传 /vision/check → 千问 VL 识别 → 规则引擎判定
 * → 伪 AR 风险标签叠加在快照上。
 */
export default function VisionCam() {
  const navigate = useNavigate()
  const { token } = useAuthStore()
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [cameraOn, setCameraOn] = useState(false)
  const [snapshot, setSnapshot] = useState('')
  const [result, setResult] = useState(null)
  const [streamDesc, setStreamDesc] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [facing, setFacing] = useState('environment') // 后置优先
  const [liveMode, setLiveMode] = useState(false)
  const busyRef = useRef(false)
  const lastWarnRef = useRef({ key: '', at: 0 })

  useEffect(() => {
    if (!token) navigate('/login', { replace: true })
  }, [token, navigate])

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraOn(false)
  }, [])

  const startCamera = useCallback(async (mode = 'environment') => {
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})
      }
      setCameraOn(true)
      setFacing(mode)
    } catch (e) {
      const name = e && e.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError('没有拿到摄像头权限，请在浏览器设置里允许摄像头后重试。')
      } else if (name === 'OverconstrainedError') {
        setError('当前朝向的摄像头不可用，请尝试切换前后摄像头。')
      } else {
        setError('无法打开摄像头：' + (e.message || '未知错误'))
      }
    }
  }, [])

  // 页面卸载时释放摄像头
  useEffect(() => () => stopCamera(), [stopCamera])

  // 抽一帧：返回 base64，不落 snapshot（实时模式下不打断取景）
  const grabFrame = useCallback(() => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return ''
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.8)
  }, [])

  // 一次识别（手动 / 实时共用）：流式描述 + 规则判定 + 高危语音（带去重）
  const runCheck = useCallback(async (frame, { live = false } = {}) => {
    if (!frame || busyRef.current) return
    busyRef.current = true
    setLoading(true)
    setStreamDesc('')
    setError('')
    try {
      const res = await visionCheckStream(frame, {
        onDelta: (_chunk, full) => setStreamDesc(full),
      })
      setResult(res)
      if (res && res.available === false && res.tip) setError(res.tip)
      if (res && res.must_warn) {
        // 实时模式同一类风险 8 秒内只喊一次，避免每帧重复念
        const key = `${res.level}|${(res.consequence || '').slice(0, 24)}`
        const now = Date.now()
        const silent = live && key === lastWarnRef.current.key && now - lastWarnRef.current.at < 8000
        if (!silent) {
          lastWarnRef.current = { key, at: now }
          let line = '危险操作！'
          if (res.consequence) line += ` 后果：${res.consequence}`
          if (res.correction) {
            const first = String(res.correction).split('\n').filter(Boolean)[0]
            if (first) line += ` 正确做法：${first}`
          }
          notifyHighRisk(line, { expression: 'alert', ms: 10000 })
        }
      }
    } catch (e) {
      if (!live) setError('分析失败：' + (e.message || '网络错误'))
    } finally {
      busyRef.current = false
      setLoading(false)
    }
  }, [])

  // 实时巡逻：每 2.5 秒自动抓帧。云端 VL 每帧 1~3 秒，busyRef 防请求堆积
  useEffect(() => {
    if (!liveMode || !cameraOn) return
    const timer = setInterval(() => runCheck(grabFrame(), { live: true }), 2500)
    return () => clearInterval(timer)
  }, [liveMode, cameraOn, grabFrame, runCheck])

  const toggleLive = () => {
    if (liveMode) {
      setLiveMode(false)
    } else {
      setSnapshot('')
      setResult(null)
      setStreamDesc('')
      setError('')
      lastWarnRef.current = { key: '', at: 0 }
      setLiveMode(true)
    }
  }

  const capture = () => {
    const frame = grabFrame()
    if (!frame) return
    setSnapshot(frame)
    setResult(null)
    setStreamDesc('')
    setError('已拍下画面，点「分析风险」让 AI 自动识别。')
  }

  const analyze = async () => {
    if (!snapshot) {
      setError('请先拍照，再点分析。')
      return
    }
    await runCheck(snapshot)
  }

  const retake = () => {
    setSnapshot('')
    setResult(null)
    setStreamDesc('')
    setError('')
  }

  const switchCamera = () => {
    const next = facing === 'environment' ? 'user' : 'environment'
    stopCamera()
    startCamera(next)
  }

  return (
    <div className="mvc">
      {/* 顶部栏 */}
      <header className="mvc-top">
        <button type="button" className="mvc-back" onClick={() => navigate(-1)} aria-label="返回">‹</button>
        <span className="mvc-title">摄像头操作纠错</span>
        <button type="button" className="mvc-topbtn" onClick={switchCamera} disabled={!cameraOn} aria-label="切换摄像头">⇄</button>
      </header>

      {/* 取景 / 快照区：实时模式下 video 常驻，风险标签直接叠在实时画面上 */}
      <div className="mvc-stage">
        {(!snapshot || liveMode) ? (
          <>
            <video ref={videoRef} className="mvc-video" playsInline muted autoPlay />
            {!cameraOn && (
              <div className="mvc-placeholder">
                <div className="mvc-placeholder__icon">📷</div>
                <p className="mvc-placeholder__text">开启摄像头，把手机对准你的实验操作</p>
                <button type="button" className="mvc-btn mvc-btn--primary" onClick={() => startCamera('environment')}>开启后置摄像头</button>
                <button type="button" className="mvc-btn mvc-btn--ghost" onClick={() => startCamera('user')}>用前置摄像头</button>
              </div>
            )}
          </>
        ) : (
          <div className="mvc-shot">
            <img src={snapshot} alt="操作快照" className="mvc-snapshot" />
            {result && (
              <div className={`mvc-ar ${result.must_warn ? 'mvc-ar--warn' : 'mvc-ar--safe'}`}>
                <span className="mvc-ar__badge">{LEVEL_LABEL[result.level] || result.level}</span>
                {result.risk_score != null && <span className="mvc-ar__score">风险分 {result.risk_score}</span>}
              </div>
            )}
          </div>
        )}
        {/* 实时 AR 叠加层：跟随实时画面 */}
        {liveMode && result && (
          <div className={`mvc-ar ${result.must_warn ? 'mvc-ar--warn' : 'mvc-ar--safe'}`}>
            <span className="mvc-ar__badge">{LEVEL_LABEL[result.level] || result.level}</span>
            {result.risk_score != null && <span className="mvc-ar__score">风险分 {result.risk_score}</span>}
          </div>
        )}
        {liveMode && (
          <div className="mvc-live-tag">{loading ? '识别中…' : '实时监控中'}</div>
        )}
      </div>

      {/* 错误 / 提示 */}
      {error && <div className="mvc-error">{error}</div>}

      {/* AI 看到的画面（流式：描述逐字出现，识别中带闪烁光标） */}
      {(streamDesc || (result && result.frame_description)) && (
        <div className="mvc-desc">
          <div className="mvc-desc__label">
            AI 看到的画面
            {loading && <span className="mvc-desc__busy">识别中…</span>}
          </div>
          <div className="mvc-desc__text">
            {streamDesc || result.frame_description}
            {loading && <span className="mvc-cursor">▌</span>}
          </div>
        </div>
      )}

      {/* 判定结果 */}
      {result && (
        <div className={`mvc-result ${result.must_warn ? 'mvc-result--warn' : 'mvc-result--safe'}`}>
          {result.must_warn ? (
            <>
              <div className="mvc-result__badge">检测到风险（{LEVEL_LABEL[result.level] || result.level}）</div>
              {result.consequence && <div className="mvc-result__conseq">后果：{result.consequence}</div>}
              {result.correction && <div className="mvc-result__corr">纠正：{result.correction}</div>}
              {!result.consequence && result.tip && <div className="mvc-result__tip">{result.tip}</div>}
            </>
          ) : (
            <>
              <div className="mvc-result__badge mvc-result__badge--ok">这一步看起来安全</div>
              {result.tip && <div className="mvc-result__tip">{result.tip}</div>}
            </>
          )}
        </div>
      )}

      {/* 底部操作栏：实时模式常驻开关 + 手动拍照/分析 */}
      <footer className="mvc-actions">
        <button
          type="button"
          className={`mvc-btn mvc-btn--big ${liveMode ? 'mvc-btn--warn' : 'mvc-btn--ghost'}`}
          disabled={!cameraOn}
          onClick={toggleLive}
        >
          {liveMode ? '⏹ 停止实时识别' : '🔴 实时识别'}
        </button>
        {!liveMode && (!snapshot ? (
          <button type="button" className="mvc-btn mvc-btn--primary mvc-btn--big" disabled={!cameraOn || loading} onClick={capture}>拍照识别</button>
        ) : (
          <>
            <button type="button" className="mvc-btn mvc-btn--ghost mvc-btn--big" disabled={loading} onClick={retake}>重拍</button>
            <button type="button" className="mvc-btn mvc-btn--primary mvc-btn--big" disabled={loading} onClick={analyze}>
              {loading ? 'AI 识别中…' : '分析风险'}
            </button>
          </>
        ))}
      </footer>
    </div>
  )
}
