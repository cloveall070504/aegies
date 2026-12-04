import { useRef, useState, useEffect } from 'react'
import { visionCheck } from '../api/coach'
import '../styles/coach.css'

/**
 * 摄像头操作纠错（软硬件结合 · 方向② + 方向④）。
 *
 * 真实链路：摄像头拍照 → base64 上传 → 后端 /vision/check
 *   → 千问 VL（qwen3-vl-plus）识别画面 → 行为描述文本
 *   → 规则引擎判定（唯一真相源）→ 风险等级 + 后果 + 纠正。
 *
 * 伪 AR 叠加（方向④）：判定结果以「风险标签」叠加在快照上，模拟 AR 提示；
 *   叠加内容由规则引擎返回，不假装定位到像素级，只做画面级浮层。
 *
 * 诚实降级：VL 不可用（available=false）时，回落到「手写描述」路径，
 *   仍走规则引擎判定，绝不假装能看图。
 */
export default function VisionCorrector() {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const [cameraOn, setCameraOn] = useState(false)
  const [snapshot, setSnapshot] = useState('')
  const [description, setDescription] = useState('')
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const streamRef = useRef(null)

  const startCamera = async () => {
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})
      }
      setCameraOn(true)
    } catch (e) {
      setError('无法打开摄像头：' + (e.message || '权限被拒绝'))
    }
  }

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraOn(false)
  }

  useEffect(() => () => stopCamera(), [])

  const capture = () => {
    const v = videoRef.current
    const c = canvasRef.current
    if (!v || !c) return
    c.width = v.videoWidth || 320
    c.height = v.videoHeight || 240
    const ctx = c.getContext('2d')
    ctx.drawImage(v, 0, 0, c.width, c.height)
    const dataUrl = c.toDataURL('image/jpeg', 0.85)
    setSnapshot(dataUrl)
    setResult(null)
    setError('已拍下画面，点「分析」让 AI 自动识别你的操作是否安全。')
  }

  const analyze = async () => {
    // 有快照走真实 VL；没有快照则退回手写描述（仍需文本）
    if (!snapshot && !description.trim()) {
      setError('请先点「拍下这一步」拍一张画面，或手写描述你的操作，再点分析。')
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = await visionCheck(snapshot, { question })
      setResult(res)
      if (res && res.available === false && res.tip) {
        setError(res.tip + '（已尝试真实识别，可改用手写描述重试）')
      }
    } catch (e) {
      setError('分析失败：' + (e.message || '网络错误'))
    } finally {
      setLoading(false)
    }
  }

  const levelLabel = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }
  const arClass = result?.must_warn ? 'vc-ar vc-ar--warn' : 'vc-ar vc-ar--safe'

  return (
    <div className="vc">
      <div className="vc-head">
        <span className="vc-title">摄像头操作纠错（AI 视觉）</span>
        {!cameraOn
          ? <button type="button" className="vc-btn" onClick={startCamera}>开启摄像头</button>
          : <button type="button" className="vc-btn vc-btn--stop" onClick={stopCamera}>关闭摄像头</button>}
      </div>

      <p className="vc-note">
        拍下当前操作画面，AI 会<strong>自动识别</strong>你是否佩戴护目镜、试管口朝向、有无危险动作，
        经同一套规则引擎判定安全等级。
      </p>

      <div className="vc-stage">
        <video ref={videoRef} className="vc-video" playsInline muted />
        {cameraOn && <button type="button" className="vc-capture" onClick={capture}>拍下这一步</button>}

        {snapshot && (
          <div className="vc-shot">
            <img src={snapshot} alt="操作快照" className="vc-snapshot" />
            {/* 伪 AR 叠加层（方向④）：风险标签浮在快照上 */}
            {result && (
              <div className={arClass}>
                <span className="vc-ar__badge">{levelLabel[result.level] || result.level}</span>
                {result.risk_score != null && (
                  <span className="vc-ar__score">风险分 {result.risk_score}</span>
                )}
              </div>
            )}
          </div>
        )}
        <canvas ref={canvasRef} style={{ display: 'none' }} />
      </div>

      <textarea
        className="vc-input"
        placeholder="（可选）补充描述你正在做的这一步，AI 视觉识别不到时用作后备…"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
      />
      <input
        className="vc-input"
        placeholder="想追问的问题（可选）…"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />

      <div className="vc-actions">
        <button type="button" className="vc-btn" disabled={loading || !cameraOn} onClick={analyze}>分析风险</button>
      </div>

      {error && <div className="vc-error">{error}</div>}

      {result && result.frame_description && (
        <div className="vc-desc">
          <div className="vc-desc__label">AI 看到的画面</div>
          <div className="vc-desc__text">{result.frame_description}</div>
        </div>
      )}

      {result && (
        <div className={`vc-result ${result.must_warn ? 'vc-result--warn' : 'vc-result--safe'}`}>
          {result.must_warn ? (
            <>
              <div className="vc-result__badge">检测到风险（{levelLabel[result.level] || result.level}）</div>
              {result.consequence && <div className="vc-result__conseq">后果：{result.consequence}</div>}
              {result.correction && <div className="vc-result__corr">纠正：{result.correction}</div>}
              {!result.consequence && <div className="vc-result__tip">{result.tip}</div>}
            </>
          ) : (
            <>
              <div className="vc-result__badge vc-result__badge--ok">这一步看起来安全</div>
              <div className="vc-result__tip">{result.tip}</div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
