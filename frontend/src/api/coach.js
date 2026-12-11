import client from './client'
import useAuthStore from '../store/authStore'

// 主题内部键 → 面向学生中文标签（与后端 TOPIC_LABELS 保持一致，避免把 dilution/heating_tube 暴露给学生）
export const TOPIC_LABELS = {
  dilution: '浓硫酸稀释',
  heating_tube: '试管加热',
  smell_gas: '闻气体',
  waste: '废液处理',
  reactive_metal: '活泼金属',
  generic: '实验操作',
}

export function topicLabel(key) {
  return TOPIC_LABELS[key] || key || '实验操作'
}

/**
 * 数字人教练 12 项能力前端入口（prefix /companion/coach）。
 *
 * client 响应拦截器已把 {code,message,data} 解包为 data 本体，
 * 因此下面每个函数 return 的就是后端 ok(...) 里的 data 对象，
 * 调用方直接取字段即可（与 companionChat 一致）。
 *
 * 安全口径：所有"风险结论"字段（level / tip / must_warn 等）都来自规则引擎，
 * 本文件只做转发，不重写任何安全结论。
 */
export function coachSocratic({ operationText, studentAnswer = '' }) {
  return client.post('/companion/coach/socratic', {
    operation_text: operationText,
    student_answer: studentAnswer,
  })
}

export function coachHints({ text, level = 0 }) {
  return client.post('/companion/coach/hints', { text, level })
}

export function coachAttribute({ operationText, studentAnswer = '' }) {
  return client.post('/companion/coach/attribute', {
    operation_text: operationText,
    student_answer: studentAnswer,
  })
}

export function coachState({ speed = 2.0, accuracy = 0.8, confusionRate = 0.1 }) {
  return client.post('/companion/coach/state', {
    speed,
    accuracy,
    confusion_rate: confusionRate,
  })
}

export function coachProfile() {
  return client.get('/companion/coach/profile')
}

export function coachWeakReminder(topic = '') {
  return client.get('/companion/coach/weak-reminder', { params: { topic } })
}

export function coachEmotion({ text = '', signals = {} }) {
  return client.post('/companion/coach/emotion', { text, signals })
}

export function coachInterrupt(sessionId = 'default') {
  return client.post('/companion/coach/interrupt', { session_id: sessionId })
}

export function coachInterruptStatus(sessionId = 'default') {
  return client.get('/companion/coach/interrupt/status', { params: { session_id: sessionId } })
}

export function coachSpeechRate() {
  return client.get('/companion/coach/speech-rate')
}

export function coachSetPrefs(prefs) {
  return client.post('/companion/coach/prefs', { prefs })
}

export function coachBadges() {
  return client.get('/companion/coach/badges')
}

export function coachAward(event = 'experiment_done') {
  // 注意：axios post 第三参是 config，query 放 params
  return client.post('/companion/coach/award', null, { params: { event } })
}

export function coachVisionCheck({ frameDescription, question = '' }) {
  return client.post('/companion/coach/vision-check', {
    frame_description: frameDescription,
    question,
  })
}

export function coachVisionAsk({ frameDescription, question = '' }) {
  return client.post('/companion/coach/vision-ask', {
    frame_description: frameDescription,
    question,
  })
}

// 真实视觉识别（软硬件结合·方向②）：拍照 base64 上传，后端先经千问 VL 识别画面，
// 再走规则引擎判定，返回 { available, must_warn, level, risk_score, consequence, correction, frame_description, tip }。
export function visionCheck(imageBase64, { question = '' } = {}) {
  return client.post('/vision/check', { image: imageBase64, question }, { timeout: 90000 })
}

/**
 * 流式版视觉识别（SSE）：画面描述逐字吐出，最后给一次风险结论。
 *
 * 事件类型：start / delta / result / done / error
 *   onDelta(text, full)   —— 每收到一段画面描述
 *   onResult(payload)     —— 规则引擎判定结果（与 visionCheck 返回结构一致）
 * 返回 result（未收到则给降级对象）。
 */
export async function visionCheckStream(imageBase64, { onDelta, onResult, question = '' } = {}) {
  const token = useAuthStore.getState().token || ''
  const resp = await fetch('/api/v1/vision/check/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Client-Type': 'pc',
    },
    body: JSON.stringify({ image: imageBase64, question }),
  })
  if (!resp.ok || !resp.body) {
    let msg = '流式识别失败'
    try { const b = await resp.json(); msg = b.message || msg } catch (_) {}
    throw new Error(msg)
  }
  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buf = ''
  let full = ''
  let result = null
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const parts = buf.split('\n\n')
    buf = parts.pop() // 末尾可能不完整，留给下次
    for (const part of parts) {
      const line = part.trim()
      if (!line.startsWith('data:')) continue
      let obj
      try { obj = JSON.parse(line.slice(5).trim()) } catch (_) { continue }
      if (obj.type === 'delta') {
        full += obj.text
        if (onDelta) onDelta(obj.text, full)
      } else if (obj.type === 'result') {
        result = obj.payload
        if (onResult) onResult(result)
      } else if (obj.type === 'error') {
        throw new Error(obj.message || '识别失败')
      }
    }
  }
  return result || { available: false, must_warn: false, tip: '未收到识别结果。', frame_description: full }
}

export default {
  coachSocratic,
  coachHints,
  coachAttribute,
  coachState,
  coachProfile,
  coachWeakReminder,
  coachEmotion,
  coachInterrupt,
  coachInterruptStatus,
  coachSpeechRate,
  coachSetPrefs,
  coachBadges,
  coachAward,
  coachVisionCheck,
  coachVisionAsk,
  visionCheck,
  visionCheckStream,
}
