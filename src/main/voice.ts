import { app, globalShortcut } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { env, pipeline } from '@huggingface/transformers'
import { sendEvent } from './exec'
import { store } from './store'
import type { Result } from '../shared/types'

/**
 * 离线语音识别（Whisper tiny / ONNX int8）。
 * 模型随包内置在 resources/whisper-tiny，全程本地推理，音频不出本机。
 */

type Transcriber = Awaited<ReturnType<typeof pipeline<'automatic-speech-recognition'>>>

let transcriberPromise: Promise<Transcriber> | null = null

/** 模型文件实际所在目录 */
function modelDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'whisper-tiny')
    : path.join(app.getAppPath(), 'resources', 'whisper-tiny')
}

/** transformers.js 的 localModelPath 必须指向包含 <model-id> 目录的父级 */
function modelPath(): string {
  return path.dirname(modelDir()) + path.sep
}

/** model id 必须来自模型目录本身，不能对父级 localModelPath 取 basename */
function modelId(): string {
  return path.basename(modelDir())
}

async function getTranscriber(): Promise<Transcriber> {
  if (!transcriberPromise) {
    env.allowLocalModels = true
    env.allowRemoteModels = false
    env.localModelPath = modelPath()
    transcriberPromise = pipeline(
      'automatic-speech-recognition',
      modelId(),
      { dtype: 'q8', device: 'cpu' }
    ) as Promise<Transcriber>
  }
  return transcriberPromise
}

/** 预热模型：应用空闲时加载，避免首次录音等待 */
export async function preloadVoiceModel(): Promise<void> {
  await getTranscriber()
}

/** 是否已加载模型（用于设置页显示状态） */
export function isVoiceModelReady(): boolean {
  return transcriberPromise !== null
}

/** 语音功能整体状态 */
export function getVoiceStatus(): { available: boolean; ready: boolean } {
  return { available: isVoiceAvailable(), ready: isVoiceModelReady() }
}

/** 语音资源是否随包可用 */
export function isVoiceAvailable(): boolean {
  return fs.existsSync(path.join(modelDir(), 'config.json'))
}

/** 当前语音快捷键 */
export function getVoiceHotkey(): string {
  return store.getSettings().voiceHotkey || 'Control+Shift+Space'
}

/**
 * 注册/重绑全局快捷键。触发时广播 voice-hotkey 事件给渲染进程，
 * 由当前聚焦的 AI 助手面板开始录音；未打开面板时忽略。
 */
export function rebindVoiceHotkey(accelerator?: string): string {
  const key = String(accelerator ?? getVoiceHotkey()).trim() || 'Control+Shift+Space'
  globalShortcut.unregisterAll()
  const ok = globalShortcut.register(key, () => {
    sendEvent({ type: 'voiceHotkey', jobId: 'voice', data: key })
  })
  if (!ok) throw new Error(`快捷键 ${key} 已被其它程序占用`)
  store.setSettings({ ...store.getSettings(), voiceHotkey: key })
  return key
}

/** 应用启动时按持久化设置注册快捷键 */
export function initVoiceHotkey(): void {
  try {
    rebindVoiceHotkey(getVoiceHotkey())
  } catch {
    // 快捷键被占用时静默降级，用户可在设置里改用其它组合
  }
}

/**
 * 识别 16kHz 单声道 PCM。
 * @param samples 归一化到 [-1, 1] 的采样点
 * @param language 语言提示，默认中文
 */
export async function transcribeVoice(samples: number[], language = 'zh'): Promise<Result<string>> {
  try {
    if (!samples.length) return { ok: false, error: '音频数据为空' }
    const transcriber = await getTranscriber()
    const audio = Float32Array.from(samples)
    const result = await transcriber(audio, {
      language,
      task: 'transcribe'
    })
    const text = typeof result === 'string' ? result : (result as { text?: string }).text ?? ''
    return { ok: true, data: text.trim() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
