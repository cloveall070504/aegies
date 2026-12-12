import { Canvas, useFrame } from '@react-three/fiber'
import { OrbitControls, Text, RoundedBox } from '@react-three/drei'
import { useMemo, useRef, useEffect } from 'react'
import * as THREE from 'three'
import '../styles/lab3d-result.css'

const LEVEL_COLOR = { high: '#ff5252', medium: '#ffb74d', low: '#4fc3f7', none: '#66bb6a' }
const LEVEL_LABEL = { high: '高风险', medium: '中风险', low: '低风险', none: '安全' }

// 慢镜头：模态打开前 1.4 秒动画以 0.4 倍速播放，之后恢复常速。
// 各动画共享同一时钟映射（由挂载时刻起算），避免节奏不一致。
let _modalMountAt = null
function animTime(clock) {
  if (_modalMountAt === null) _modalMountAt = clock.elapsedTime
  const t = clock.elapsedTime - _modalMountAt
  return t < 1.4 ? t * 0.4 : 0.56 + (t - 1.4)
}

// 后果动画在模态里持续循环播放，便于看清
function Splash({ color = '#ff5252', count = 46 }) {
  const ref = useRef()
  const ps = useMemo(() => Array.from({ length: count }, () => ({
    a: Math.random() * Math.PI * 2, s: 0.8 + Math.random() * 1.8,
    h: 0.6 + Math.random() * 1.0, d: Math.random(),
  })), [count])
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = (animTime(clock) * 0.75) % 1.7
    ref.current.children.forEach((p, i) => {
      const q = ps[i]
      p.position.x = Math.cos(q.a) * q.s * t
      p.position.z = Math.sin(q.a) * q.s * t
      p.position.y = q.h * Math.sin(Math.PI * t) * (1 + q.d * 0.5)
      p.visible = t < 1.25
    })
  })
  return (
    <group ref={ref} position={[0, 1.3, 0]}>
      {ps.map((_, i) => (
        <mesh key={i}>
          <sphereGeometry args={[0.055, 10, 10]} />
          <meshBasicMaterial color={color} transparent opacity={0.92} />
        </mesh>
      ))}
    </group>
  )
}

function Fire() {
  const ref = useRef()
  useFrame(({ clock }) => {
    if (!ref.current) return
    ref.current.children.forEach((m, i) => {
      m.scale.y = 0.85 + Math.sin(animTime(clock) * 8 + i) * 0.25
      m.rotation.y += 0.02
    })
  })
  return (
    <group ref={ref} position={[0, 1.3, 0]}>
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} position={[(i - 2) * 0.2, 0.2, ((i % 2) - 0.5) * 0.18]}>
          <coneGeometry args={[0.2, 0.85 + i * 0.1, 12]} />
          <meshBasicMaterial color={i % 2 ? '#ff7043' : '#ffca28'} transparent opacity={0.8} />
        </mesh>
      ))}
      <pointLight color="#ff5722" intensity={6} distance={8} position={[0, 0.8, 0]} />
    </group>
  )
}

function Crack() {
  const ref = useRef()
  const shards = useMemo(() => Array.from({ length: 22 }, () => ({
    a: Math.random() * Math.PI * 2, s: 1 + Math.random() * 2, r: Math.random() * Math.PI,
  })), [])
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = (animTime(clock) * 0.7) % 1.6
    ref.current.children.forEach((p, i) => {
      const q = shards[i]
      p.position.x = Math.cos(q.a) * q.s * t
      p.position.z = Math.sin(q.a) * q.s * t
      p.position.y = 1.3 + q.s * t - 2.4 * t * t
      p.rotation.z = q.r + t * 5
      p.visible = t < 1.3
    })
  })
  return (
    <group ref={ref}>
      {shards.map((_, i) => (
        <mesh key={i}>
          <tetrahedronGeometry args={[0.1]} />
          <meshStandardMaterial color="#cfd8dc" metalness={0.3} roughness={0.4} />
        </mesh>
      ))}
    </group>
  )
}

function Effects({ effect }) {
  if (effect === 'splash') return <Splash />
  if (effect === 'boil') return <Splash color="#b3e5fc" />
  if (effect === 'fire') return <Fire />
  if (effect === 'crack') return <Crack />
  return null
}

function Beaker() {
  return (
    <group>
      <mesh castShadow>
        <cylinderGeometry args={[0.34, 0.29, 0.66, 28, 1, true]} />
        <meshPhysicalMaterial color="#bfe9ff" transparent opacity={0.3} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, -0.14, 0]}>
        <cylinderGeometry args={[0.27, 0.27, 0.34, 28]} />
        <meshStandardMaterial color="#ff7043" emissive="#d84315" emissiveIntensity={0.35} transparent opacity={0.9} />
      </mesh>
      <mesh position={[0, -0.33, 0]}>
        <cylinderGeometry args={[0.29, 0.29, 0.03, 28]} />
        <meshStandardMaterial color="#bfe9ff" transparent opacity={0.5} />
      </mesh>
    </group>
  )
}

function Scene({ effect, level }) {
  const color = LEVEL_COLOR[level] || '#ff5252'
  // 每次打开后果窗都从慢镜头重新开始计时
  useEffect(() => { _modalMountAt = null }, [])
  return (
    <Canvas shadows camera={{ position: [3.4, 2.6, 4.4], fov: 40 }} dpr={[1, 1.75]} gl={{ antialias: true }}>
      <group position={[0, 0.9, 0]}>
        <RoundedBox args={[3.2, 0.16, 2.2]} radius={0.05} position={[0, -0.05, 0]} receiveShadow>
          <meshStandardMaterial color="#1b2740" metalness={0.35} roughness={0.6} />
        </RoundedBox>
        <group position={[0, 0.33, 0]}><Beaker /></group>
        <Effects effect={effect} />
        {effect !== 'none' && (
          <Text position={[0, 2.05, 0]} fontSize={0.2} color={color} anchorX="center">
            {effect === 'fire' ? '起 火' : effect === 'crack' ? '炸 裂' : effect === 'boil' ? '暴 沸' : '喷 溅'}
          </Text>
        )}
      </group>
      <ambientLight intensity={0.75} />
      <directionalLight position={[4, 8, 5]} intensity={1.3} castShadow />
      <pointLight position={[-3, 3, -2]} color={color} intensity={0.7} distance={10} />
      <OrbitControls enablePan={false} minDistance={3} maxDistance={8} maxPolarAngle={Math.PI / 2.05} target={[0, 1.3, 0]} autoRotate autoRotateSpeed={0.6} />
    </Canvas>
  )
}

export default function Lab3DResultModal({ result, effect, onClose }) {
  if (!result) return null
  const level = result.level || 'none'
  const color = LEVEL_COLOR[level] || '#ff5252'
  const rem = result.reminder || {}
  const danger = level === 'high' || level === 'medium'

  return (
    <div className="mres-backdrop" onClick={onClose}>
      <div className={`mres${danger ? ' mres--danger' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="mres__head">
          <span className="mres__title" style={{ color }}>⚠️ 后果演示 · {LEVEL_LABEL[level]}</span>
          <button type="button" className="mres__close" onClick={onClose}>关闭 ×</button>
        </div>
        <div className="mres__stage">
          <div className="mres__canvas-wrap">
            <Scene effect={effect} level={level} />
          </div>
          {danger && <div className="mres__vignette" />}
          <div className="mres__stage-hint">🖱️ 可拖动旋转 · 后果循环演示中</div>
        </div>
        <div className="mres__body">
          {result.predictLabel && (
            <div className={`mres__predict${result.predictCorrect ? ' mres__predict--ok' : ''}`}>
              {result.predictCorrect ? '✓ 预判正确' : '✗ 预判偏差'} · 你选的是「{result.predictLabel}」
            </div>
          )}
          <div className="mres__behavior">执行操作：{result.behavior}</div>
          {danger && result.consequence && (
            <div className="mres__consequence">
              <div className="mres__label" style={{ color }}>风险后果</div>
              <p>{result.consequence}</p>
            </div>
          )}
          {rem.advice && (
            <div className="mres__advice">
              <div className="mres__label">✅ 修改意见</div>
              <p>{rem.advice}</p>
            </div>
          )}
          {!danger && <p className="mres__safe">这一步操作规范，可以放心继续。</p>}
        </div>
        <div className="mres__foot">
          <button type="button" className="mres__ok" onClick={onClose}>我看明白了，继续</button>
        </div>
      </div>
    </div>
  )
}
