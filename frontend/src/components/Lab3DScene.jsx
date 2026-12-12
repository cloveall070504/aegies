import { Canvas, useFrame } from '@react-three/fiber'
import { OrbitControls, Text, Float, RoundedBox, Environment } from '@react-three/drei'
import { useMemo, useRef, useState, Suspense } from 'react'
import * as THREE from 'three'

/**
 * 3D 化学实验室场景（纯视觉层）。
 *
 * 说明：本组件只负责「把实验台、器材和后果动画画出来」，不做任何风险判定。
 * 判定一律走后端规则引擎（/simulate/step），组件只接收后果类型来播放动画，
 * 与项目「规则引擎是唯一事实源」的原则保持一致。
 *
 * props:
 *   focus    - 当前高亮器材 key（beaker / burner / reagent / ppe / fume / gas / burette）
 *   effect   - 后果动画类型（splash / boil / fire / crack / none）
 *   onPick   - 点击器材回调 (key)
 *   sceneKey - 场景代码，决定摆件形态
 */

const CYAN = '#00e5ff'
const HIGHLIGHT = '#ffcf5c'

// ---------- 通用小件 ----------
function LabTable() {
  return (
    <group>
      {/* 台面 */}
      <RoundedBox args={[6, 0.22, 3]} radius={0.06} position={[0, 0.9, 0]} receiveShadow castShadow>
        <meshStandardMaterial color="#1b2740" metalness={0.35} roughness={0.6} />
      </RoundedBox>
      {/* 台沿高亮 */}
      <mesh position={[0, 1.01, 1.52]}>
        <boxGeometry args={[6, 0.03, 0.03]} />
        <meshBasicMaterial color={CYAN} />
      </mesh>
      {/* 桌腿 */}
      {[[-2.7, -1.25], [2.7, -1.25], [-2.7, 1.25], [2.7, 1.25]].map(([x, z], i) => (
        <mesh key={i} position={[x, 0.45, z]} castShadow>
          <boxGeometry args={[0.12, 0.9, 0.12]} />
          <meshStandardMaterial color="#101a2e" metalness={0.5} roughness={0.5} />
        </mesh>
      ))}
      {/* 地面 */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[26, 26]} />
        <meshStandardMaterial color="#0a1020" roughness={1} />
      </mesh>
      <gridHelper args={[26, 26, '#16324a', '#101b2c']} position={[0, 0.005, 0]} />
    </group>
  )
}

// 交互器材外壳：高亮 + 悬浮点击
function Interactive({ id, focus, onPick, children, position }) {
  const [hover, setHover] = useState(false)
  const active = focus === id
  return (
    <group
      position={position}
      onClick={(e) => {
        e.stopPropagation()
        // 传出点击的屏幕坐标，供容器在器材旁弹出操作气泡
        const native = e.nativeEvent || e
        onPick && onPick(id, { x: native.clientX || 0, y: native.clientY || 0 })
      }}
      onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer' }}
      onPointerOut={() => { setHover(false); document.body.style.cursor = 'auto' }}
    >
      {(active || hover) && (
        <mesh position={[0, 0.02, 0]}>
          <ringGeometry args={[0.32, 0.42, 32]} />
          <meshBasicMaterial color={active ? HIGHLIGHT : CYAN} transparent opacity={0.85} side={THREE.DoubleSide} />
        </mesh>
      )}
      {children}
      {active && (
        <Float speed={3} floatIntensity={0.25}>
          <Text position={[0, 0.85, 0]} fontSize={0.18} color={HIGHLIGHT} anchorX="center">
            ▼ 已选中
          </Text>
        </Float>
      )}
    </group>
  )
}

// 烧杯
function Beaker({ color = '#4fc3f7', fill = 0.45 }) {
  return (
    <group>
      <mesh castShadow>
        <cylinderGeometry args={[0.26, 0.22, 0.5, 24, 1, true]} />
        <meshPhysicalMaterial color="#bfe9ff" transparent opacity={0.32} roughness={0.1} metalness={0} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, -0.25, 0]}>
        <cylinderGeometry args={[0.22, 0.22, 0.03, 24]} />
        <meshStandardMaterial color="#bfe9ff" transparent opacity={0.5} />
      </mesh>
      {/* 液体 */}
      <mesh position={[0, -0.25 + fill * 0.25, 0]}>
        <cylinderGeometry args={[0.205, 0.205, fill * 0.48, 24]} />
        <meshStandardMaterial color={color} transparent opacity={0.85} emissive={color} emissiveIntensity={0.25} />
      </mesh>
      {/* 杯嘴 */}
      <mesh position={[0.24, 0.24, 0]} rotation={[0, 0, -0.4]}>
        <boxGeometry args={[0.08, 0.05, 0.16]} />
        <meshStandardMaterial color="#bfe9ff" transparent opacity={0.5} />
      </mesh>
    </group>
  )
}

// 酒精灯
function Burner({ flame = false }) {
  return (
    <group>
      <mesh position={[0, 0.1, 0]} castShadow>
        <sphereGeometry args={[0.2, 20, 16]} />
        <meshPhysicalMaterial color="#d9e6f2" transparent opacity={0.5} roughness={0.2} />
      </mesh>
      <mesh position={[0, 0.24, 0]}>
        <cylinderGeometry args={[0.06, 0.06, 0.12, 16]} />
        <meshStandardMaterial color="#8fa3bd" metalness={0.6} roughness={0.4} />
      </mesh>
      {flame && (
        <Float speed={8} floatIntensity={0.12} rotationIntensity={0.2}>
          <mesh position={[0, 0.44, 0]}>
            <coneGeometry args={[0.09, 0.28, 16]} />
            <meshBasicMaterial color="#ff9d3c" transparent opacity={0.9} />
          </mesh>
          <mesh position={[0, 0.4, 0]}>
            <coneGeometry args={[0.05, 0.18, 16]} />
            <meshBasicMaterial color="#fff3b0" />
          </mesh>
        </Float>
      )}
      <pointLight color="#ff9d3c" intensity={flame ? 1.6 : 0} distance={3} position={[0, 0.5, 0]} />
    </group>
  )
}

// 试剂瓶
function ReagentBottle({ color = '#ff5252' }) {
  return (
    <group>
      <mesh position={[0, 0.2, 0]} castShadow>
        <cylinderGeometry args={[0.16, 0.16, 0.4, 20]} />
        <meshPhysicalMaterial color="#cfe0ef" transparent opacity={0.4} roughness={0.1} />
      </mesh>
      <mesh position={[0, 0.12, 0]}>
        <cylinderGeometry args={[0.14, 0.14, 0.24, 20]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.2} />
      </mesh>
      <mesh position={[0, 0.45, 0]}>
        <cylinderGeometry args={[0.09, 0.1, 0.12, 16]} />
        <meshStandardMaterial color="#e53935" />
      </mesh>
      {/* 标签 */}
      <mesh position={[0, 0.22, 0.165]}>
        <planeGeometry args={[0.2, 0.14]} />
        <meshBasicMaterial color="#f5f5f5" />
      </mesh>
    </group>
  )
}

// 试管架 + 试管
function TestTubeRack() {
  return (
    <group>
      <mesh position={[0, 0.05, 0]} castShadow>
        <boxGeometry args={[0.85, 0.1, 0.32]} />
        <meshStandardMaterial color="#6b4f3a" roughness={0.8} />
      </mesh>
      {[-0.3, 0, 0.3].map((x, i) => (
        <group key={i} position={[x, 0.32, 0]}>
          <mesh>
            <cylinderGeometry args={[0.06, 0.06, 0.5, 14, 1, true]} />
            <meshPhysicalMaterial color="#cfeaff" transparent opacity={0.35} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, -0.12, 0]}>
            <cylinderGeometry args={[0.05, 0.05, 0.2, 14]} />
            <meshStandardMaterial color={i === 1 ? '#66bb6a' : '#4fc3f7'} emissive={i === 1 ? '#2e7d32' : '#0277bd'} emissiveIntensity={0.3} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

// 通风橱
function FumeHood() {
  return (
    <group position={[2.25, 0, -0.9]}>
      <mesh position={[0, 1.85, 0]} castShadow>
        <boxGeometry args={[1.2, 1.6, 0.9]} />
        <meshStandardMaterial color="#17263f" metalness={0.4} roughness={0.5} />
      </mesh>
      <mesh position={[0, 1.55, 0.46]}>
        <boxGeometry args={[1.0, 0.8, 0.04]} />
        <meshPhysicalMaterial color="#7fd8ff" transparent opacity={0.18} />
      </mesh>
      <mesh position={[0, 1.55, 0.49]}>
        <boxGeometry args={[1.0, 0.02, 0.02]} />
        <meshBasicMaterial color={CYAN} />
      </mesh>
      <Text position={[0, 2.5, 0.47]} fontSize={0.14} color="#9fb3c8" anchorX="center">
        通 风 橱
      </Text>
    </group>
  )
}

// PPE 架
function PpeRack() {
  return (
    <group position={[-2.3, 0, -0.9]}>
      <mesh position={[0, 1.4, 0]} castShadow>
        <boxGeometry args={[1.1, 1.5, 0.35]} />
        <meshStandardMaterial color="#1a2b45" metalness={0.3} roughness={0.6} />
      </mesh>
      {[0.9, 1.35, 1.8].map((y, i) => (
        <mesh key={i} position={[0, y, 0.2]}>
          <boxGeometry args={[0.9, 0.03, 0.03]} />
          <meshStandardMaterial color="#5c708c" />
        </mesh>
      ))}
      {/* 护目镜 */}
      <mesh position={[-0.25, 1.42, 0.24]}>
        <torusGeometry args={[0.11, 0.035, 8, 20]} />
        <meshStandardMaterial color="#4fc3f7" transparent opacity={0.8} />
      </mesh>
      {/* 手套 */}
      <mesh position={[0.25, 1.92, 0.24]}>
        <boxGeometry args={[0.18, 0.22, 0.06]} />
        <meshStandardMaterial color="#e3f2fd" />
      </mesh>
      <Text position={[0, 2.35, 0.18]} fontSize={0.14} color="#9fb3c8" anchorX="center">
        PPE 防 护 架
      </Text>
    </group>
  )
}

// 滴定管（滴定场景）
function Burette() {
  return (
    <group>
      <mesh position={[0, 0.55, 0]}>
        <cylinderGeometry args={[0.045, 0.045, 1.1, 14]} />
        <meshPhysicalMaterial color="#d7ecff" transparent opacity={0.5} />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[0.04, 0.04, 0.6, 14]} />
        <meshStandardMaterial color="#ce93d8" emissive="#8e24aa" emissiveIntensity={0.3} />
      </mesh>
      <mesh position={[0, 1.15, 0]}>
        <boxGeometry args={[0.3, 0.04, 0.04]} />
        <meshStandardMaterial color="#78909c" metalness={0.7} />
      </mesh>
    </group>
  )
}

// 后果动画：粒子喷溅
function SplashEffect({ color = '#ff5252' }) {
  const ref = useRef()
  const particles = useMemo(() => Array.from({ length: 28 }, () => ({
    a: Math.random() * Math.PI * 2,
    s: 0.6 + Math.random() * 1.4,
    h: 0.4 + Math.random() * 0.8,
    d: Math.random() * 0.9,
  })), [])
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = (clock.elapsedTime * 0.9) % 1.6
    ref.current.children.forEach((p, i) => {
      const q = particles[i]
      p.position.x = Math.cos(q.a) * q.s * t
      p.position.z = Math.sin(q.a) * q.s * t
      p.position.y = q.h * Math.sin(Math.PI * t) * (1 + q.d * 0.4)
      p.visible = t < 1
    })
  })
  return (
    <group ref={ref} position={[0, 1.25, 0]}>
      {particles.map((_, i) => (
        <mesh key={i}>
          <sphereGeometry args={[0.035, 8, 8]} />
          <meshBasicMaterial color={color} transparent opacity={0.9} />
        </mesh>
      ))}
    </group>
  )
}

// 后果动画：暴沸气泡
function BoilEffect() {
  const ref = useRef()
  const bubbles = useMemo(() => Array.from({ length: 16 }, () => ({
    x: (Math.random() - 0.5) * 0.35,
    z: (Math.random() - 0.5) * 0.35,
    sp: 0.5 + Math.random() * 0.8,
  })), [])
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = clock.elapsedTime
    ref.current.children.forEach((b, i) => {
      const q = bubbles[i]
      const phase = (t * q.sp + i * 0.17) % 1
      b.position.y = phase * 0.7
      b.scale.setScalar(0.4 + phase * 0.9)
      b.visible = phase < 0.95
    })
  })
  return (
    <group ref={ref} position={[0, 1.1, 0]}>
      {bubbles.map((_, i) => (
        <mesh key={i}>
          <sphereGeometry args={[0.07, 10, 10]} />
          <meshBasicMaterial color="#b3e5fc" transparent opacity={0.7} />
        </mesh>
      ))}
    </group>
  )
}

// 后果动画：火焰
function FireEffect() {
  const ref = useRef()
  useFrame(({ clock }) => {
    if (!ref.current) return
    ref.current.children.forEach((m, i) => {
      m.scale.y = 0.85 + Math.sin(clock.elapsedTime * 9 + i) * 0.2
      m.rotation.y = clock.elapsedTime * (0.6 + i * 0.2)
    })
  })
  return (
    <group ref={ref} position={[0, 1.25, 0]}>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[(i - 1.5) * 0.18, 0.15, ((i % 2) - 0.5) * 0.15]}>
          <coneGeometry args={[0.16, 0.6 + i * 0.08, 10]} />
          <meshBasicMaterial color={i % 2 ? '#ff7043' : '#ffca28'} transparent opacity={0.75} />
        </mesh>
      ))}
      <pointLight color="#ff5722" intensity={4} distance={6} position={[0, 0.6, 0]} />
    </group>
  )
}

// 后果动画：炸裂碎片
function CrackEffect() {
  const ref = useRef()
  const shards = useMemo(() => Array.from({ length: 14 }, () => ({
    a: Math.random() * Math.PI * 2,
    s: 0.8 + Math.random() * 1.6,
    r: Math.random() * Math.PI,
  })), [])
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = (clock.elapsedTime * 0.8) % 1.5
    ref.current.children.forEach((p, i) => {
      const q = shards[i]
      p.position.x = Math.cos(q.a) * q.s * t
      p.position.z = Math.sin(q.a) * q.s * t
      p.position.y = 1.25 + q.s * t - 2 * t * t
      p.rotation.z = q.r + t * 4
      p.visible = t < 1.2
    })
  })
  return (
    <group ref={ref}>
      {shards.map((_, i) => (
        <mesh key={i}>
          <tetrahedronGeometry args={[0.07]} />
          <meshStandardMaterial color="#b0bec5" metalness={0.3} roughness={0.4} />
        </mesh>
      ))}
    </group>
  )
}

function Effects({ effect }) {
  if (effect === 'splash') return <SplashEffect />
  if (effect === 'boil') return <BoilEffect />
  if (effect === 'fire') return <FireEffect />
  if (effect === 'crack') return <CrackEffect />
  return null
}

// 场景内容
function LabContents({ focus, onPick, effect, sceneKey }) {
  const isBurette = sceneKey && sceneKey.includes('titration')
  return (
    <>
      <LabTable />
      <FumeHood />
      <PpeRack />

      {/* 中心主器材：滴定场景替换为滴定管，否则烧杯 */}
      <Interactive id={isBurette ? 'burette' : 'beaker'} focus={focus} onPick={onPick} position={[0, 1.16, 0.25]}>
        {isBurette ? <Burette /> : <Beaker />}
      </Interactive>

      {/* 酒精灯 */}
      <Interactive id="burner" focus={focus} onPick={onPick} position={[-0.9, 1.02, 0.25]}>
        <Burner flame={effect === 'fire' || effect === 'boil' || focus === 'burner'} />
      </Interactive>

      {/* 试剂瓶 */}
      <Interactive id="reagent" focus={focus} onPick={onPick} position={[1.1, 1.05, 0.1]}>
        <ReagentBottle />
      </Interactive>

      {/* 试管架 */}
      <Interactive id="tube" focus={focus} onPick={onPick} position={[1.85, 1.02, 0.55]}>
        <TestTubeRack />
      </Interactive>

      {/* PPE 点击热区（架前地面高亮） */}
      <Interactive id="ppe" focus={focus} onPick={onPick} position={[-2.3, 1.05, -0.35]}>
        <mesh>
          <boxGeometry args={[0.6, 0.08, 0.25]} />
          <meshStandardMaterial color="#2e7d32" emissive="#1b5e20" emissiveIntensity={0.2} />
        </mesh>
      </Interactive>

      <Effects effect={effect} />

      <mesh position={[0, 3.4, -2]}>
        <sphereGeometry args={[30, 16, 16]} />
        <meshBasicMaterial color="#070d1a" side={THREE.BackSide} />
      </mesh>
      <ambientLight intensity={0.65} />
      <directionalLight position={[4, 8, 5]} intensity={1.2} castShadow />
      <pointLight position={[-4, 4, -3]} color="#00e5ff" intensity={0.6} distance={14} />
    </>
  )
}

export default function Lab3DScene({ focus, onPick, effect = 'none', sceneKey }) {
  return (
    <Canvas
      shadows
      camera={{ position: [5.2, 3.4, 6.2], fov: 42 }}
      dpr={[1, 1.75]}
      gl={{ antialias: true, alpha: true }}
    >
      <Suspense fallback={null}>
        <LabContents focus={focus} onPick={onPick} effect={effect} sceneKey={sceneKey} />
      </Suspense>
      <OrbitControls
        enablePan={false}
        minDistance={4}
        maxDistance={12}
        maxPolarAngle={Math.PI / 2.05}
        target={[0, 1.1, 0]}
      />
    </Canvas>
  )
}
