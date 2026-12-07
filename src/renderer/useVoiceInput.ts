import { useCallback, useEffect, useRef, useState } from 'react'
import { unwrap } from './lib'

type VoiceStatus = {
  available: boolean
  ready: boolean
  hotkey: string
}

type Options = {
  /** 识别结果回调，由调用方决定填入哪个输入框 */
  onResult: (text: string) => void
  /** 是否响应全局快捷键（同一时刻只应有一个面板启用） */
  listenHotkey?: boolean
}

/** 将任意采样率的录音重采样为 16kHz 单声道 */
function resample(buffer: Float32Array, fromRate: number): Float32Array {
  if (fromRate === 16000) return buffer
  const ratio = fromRate / 16000
  const length = Math.floor(buffer.length / ratio)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    const src = Math.floor(i * ratio)
    const next = Math.min(src + 1, buffer.length - 1)
    const frac = i * ratio - src
    out[i] = buffer[src] * (1 - frac) + buffer[next] * frac
  }
  return out
}

/**
 * 离线语音输入：采集麦克风 → 16kHz PCM → 主进程 Whisper 识别。
 * 音频仅在本地内存中处理，不出本机。
 */
export function useVoiceInput({ onResult, listenHotkey = false }: Options) {
  const [status, setStatus] = useState<VoiceStatus>({ available: false, ready: false, hotkey: '' })
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [error, setError] = useState('')

  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const chunksRef = useRef<Float32Array[]>([])
  const recordingRef = useRef(false)
  const transcribingRef = useRef(false)
  const onResultRef = useRef(onResult)

  useEffect(() => { onResultRef.current = onResult }, [onResult])
  useEffect(() => { transcribingRef.current = transcribing }, [transcribing])

  useEffect(() => {
    let alive = true
    void unwrap(window.api.getVoiceStatus()).then((voice) => {
      if (alive) setStatus((s) => ({ ...s, available: voice.available, ready: voice.ready }))
    }).catch(() => undefined)
    void unwrap(window.api.getVoiceHotkey()).then((hotkey) => {
      if (alive) setStatus((s) => ({ ...s, hotkey }))
    }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  const stop = useCallback(async (): Promise<void> => {
    if (!recordingRef.current) return
    recordingRef.current = false
    setRecording(false)

    // 所有可能抛错的清理动作都放进 try；音频链路异常绝不能冒泡到 React 渲染树
    try {
      processorRef.current?.disconnect()
      processorRef.current = null
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      const context = contextRef.current
      const sampleRate = context?.sampleRate ?? 16000
      contextRef.current = null
      if (context) await context.close().catch(() => undefined)

      const parts = chunksRef.current
      chunksRef.current = []
      if (!parts.length) return
      const total = parts.reduce((sum, part) => sum + part.length, 0)
      const merged = new Float32Array(total)
      let offset = 0
      for (const part of parts) {
        merged.set(part, offset)
        offset += part.length
      }
      const audio = resample(merged, sampleRate)
      if (audio.length < 1600) {
        setError('录音时间太短')
        return
      }

      transcribingRef.current = true
      setTranscribing(true)
      setError('')
      try {
        // 保留完整 16kHz 采样（Whisper 要求），仅限制最长 30 秒避免内存与推理时间失控
        const maxSamples = 16000 * 30
        const clipped = audio.length > maxSamples ? audio.slice(0, maxSamples) : audio
        const text = await unwrap(window.api.transcribeVoice(Array.from(clipped), 'zh'))
        // 防御：即便 IPC 层未来误返回非字符串，也不能把对象写进输入框状态，
        // 否则下一次渲染 input.trim() 会抛异常并白屏。
        if (typeof text === 'string' && text) onResultRef.current(text)
      } finally {
        transcribingRef.current = false
        setTranscribing(false)
      }
    } catch (err) {
      transcribingRef.current = false
      setTranscribing(false)
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const start = useCallback(async (): Promise<void> => {
    if (recordingRef.current || transcribingRef.current) return
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      })
      streamRef.current = stream
      const context = new AudioContext()
      contextRef.current = context
      const source = context.createMediaStreamSource(stream)
      const processor = context.createScriptProcessor(4096, 1, 1)
      processorRef.current = processor
      processor.onaudioprocess = (event) => {
        if (!recordingRef.current) return
        const data = event.inputBuffer.getChannelData(0)
        chunksRef.current.push(new Float32Array(data))
      }
      source.connect(processor)
      processor.connect(context.destination)
      chunksRef.current = []
      recordingRef.current = true
      setRecording(true)
      // 首次使用时后台预热模型，缩短首次识别等待
      void unwrap(window.api.preloadVoiceModel()).then(() => {
        setStatus((s) => ({ ...s, ready: true }))
      }).catch(() => undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const toggle = useCallback((): void => {
    if (recordingRef.current) void stop()
    else void start()
  }, [start, stop])

  // 全局快捷键：切换录音。仅在 listenHotkey 的面板中响应。
  useEffect(() => {
    if (!listenHotkey) return
    return window.api.onEvent((event) => {
      if (event.type !== 'voiceHotkey') return
      if (recordingRef.current) void stop()
      else void start()
    })
  }, [listenHotkey, start, stop])

  useEffect(() => () => {
    recordingRef.current = false
    processorRef.current?.disconnect()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    void contextRef.current?.close().catch(() => undefined)
  }, [])

  return { status, recording, transcribing, error, start, stop, toggle }
}
