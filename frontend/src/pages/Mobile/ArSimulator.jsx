import { useRef, useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import useAuthStore from '../../store/authStore'
import { visionCheckStream } from '../../api/coach'
import { notifyHighRisk } from '../../utils/companionEvents'
import '../../styles/mobile-ar.css'

const LEVEL_LABEL = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }

/**
 * 移动端 · 手机模拟 AR 页（软硬件结合 · 伪 AR 演示）。
 *
 * 与 VisionCam 的差异：本页以「AR 叠加」为核心体验 ——
 * 实时取景时叠加取景框 + 中心瞄准框 + 四角标记（模拟 AR 扫描层），
 * 拍照后把后端识别结果（风险等级/风险分/后果/纠正）以 AR 标签形式锚定在画面上。
 */
export default function ArSimulator() {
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
  const [facing, setFacing] = useState('environment')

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

  useEffect(() => () => stopCamera(), [stopCamera])

  const capture = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
    setSnapshot(c.toDataURL('image/jpeg', 0.85))
    setResult(null)
    setStreamDesc('')
    setError('已捕获画面，点「AR 识别」叠加安全结论。')
  }

  const analyze = async () => {
    if (!snapshot) {
      setError('请先拍照，再识别。')
      return
    }
    setLoading(true)
    setError('')
    setResult(null)
    setStreamDesc('')
    try {
      // 流式识别：画面描述逐字出现，最后给规则引擎判定结果
      const res = await visionCheckStream(snapshot, {
        onDelta: (_chunk, full) => setStreamDesc(full),
      })
      setResult(res)
      if (res && res.available === false && res.tip) {
        setError(res.tip)
      }
      // 高危操作 → 数字人开口提醒（AR 页无数字人舞台，纯声音提醒）
      if (res && res.must_warn) {
        const levelLabel = LEVEL_LABEL[res.level] || ''
        let line = '危险操作！'
        if (res.consequence) line += ` 后果：${res.consequence}`
        if (res.correction) {
          const first = String(res.correction).split('\n').filter(Boolean)[0]
          if (first) line += ` 正确做法：${first}`
        }
        notifyHighRisk(line, { expression: 'alert', ms: 10000 })
      }
    } catch (e) {
      setError('识别失败：' + (e.message || '网络错误'))
    } finally {
      setLoading(false)
    }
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
    <div className="mar">
      {/* 顶部栏 */}
      <header className="mar-top">
        <button type="button" className="mar-back" onClick={() => navigate(-1)} aria-label="返回">‹</button>
        <span className="mar-title">手机 AR 安全识别</span>
        <button type="button" className="mar-topbtn" onClick={switchCamera} disabled={!cameraOn} aria-label="切换摄像头">⇄</button>
      </header>

      {/* 取景 / 快照区 */}
      <div className="mar-stage">
        {!snapshot ? (
          <>
            <video ref={videoRef} className="mar-video" playsInline muted autoPlay />
            {/* AR 扫描叠加层：实时取景时显示 */}
            {cameraOn && (
              <div className="mar-scanlayer">
                <div className="mar-scanframe">
                  <span className="mar-corner mar-corner--tl" />
                  <span className="mar-corner mar-corner--tr" />
                  <span className="mar-corner mar-corner--bl" />
                  <span className="mar-corner mar-corner--br" />
                </div>
                <div className="mar-aim" />
                <div className="mar-hint">将实验操作对准中心取景框</div>
              </div>
            )}
            {!cameraOn && (
              <div className="mar-placeholder">
                <div className="mar-placeholder__icon">📷</div>
                <p className="mar-placeholder__text">开启摄像头，用手机模拟 AR 识别实验操作</p>
                <button type="button" className="mar-btn mar-btn--primary" onClick={() => startCamera('environment')}>开启后置摄像头</button>
                <button type="button" className="mar-btn mar-btn--ghost" onClick={() => startCamera('user')}>用前置摄像头</button>
              </div>
            )}
          </>
        ) : (
          <div className="mar-shot">
            <img src={snapshot} alt="操作快照" className="mar-snapshot" />
            {/* AR 结果叠加层 */}
            {result && (
              <div className={`mar-ar mar-ar--${result.must_warn ? 'warn' : 'safe'}`}>
                <div className="mar-ar__badge">
                  {result.must_warn ? '⚠ 危险操作' : '✓ 操作安全'}
                </div>
                <div className="mar-ar__level">{LEVEL_LABEL[result.level] || result.level}</div>
                {result.risk_score != null && (
                  <div className="mar-ar__score">风险分 {result.risk_score}</div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 错误 / 提示 */}
      {error && <div className="mar-error">{error}</div>}

      {/* AI 看到的画面（流式：描述逐字出现，识别中带闪烁光标） */}
      {(streamDesc || (result && result.frame_description)) && (
        <div className="mar-desc">
          <div className="mar-desc__label">
            AI 看到的画面
            {loading && <span className="mar-desc__busy">识别中…</span>}
          </div>
          <div className="mar-desc__text">
            {streamDesc || result.frame_description}
            {loading && <span className="mar-cursor">▌</span>}
          </div>
        </div>
      )}

      {/* 判定结果详情 */}
      {result && (
        <div className={`mar-result ${result.must_warn ? 'mar-result--warn' : 'mar-result--safe'}`}>
          {result.must_warn ? (
            <>
              {result.consequence && <div className="mar-result__conseq">后果：{result.consequence}</div>}
              {result.correction && <div className="mar-result__corr">纠正：{result.correction}</div>}
            </>
          ) : (
            <div className="mar-result__safe-text">这一步看起来安全，继续保持规范操作。</div>
          )}
        </div>
      )}

      {/* 底部操作栏 */}
      <footer className="mar-actions">
        {!snapshot ? (
          <button type="button" className="mar-btn mar-btn--primary mar-btn--big" disabled={!cameraOn || loading} onClick={capture}>拍照</button>
        ) : (
          <>
            <button type="button" className="mar-btn mar-btn--ghost mar-btn--big" disabled={loading} onClick={retake}>重拍</button>
            <button type="button" className="mar-btn mar-btn--primary mar-btn--big" disabled={loading} onClick={analyze}>
              {loading ? '识别中…' : 'AR 识别'}
            </button>
          </>
        )}
      </footer>
    </div>
  )
}
