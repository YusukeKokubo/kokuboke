import { localDate, localTime } from '../../shared/date'
import { BadRequestError } from '../errors'

/**
 * 裏方の仕事の一日の境目。夜更かしした分を前の日に入れたいので、0 時ではなく 4 時で切る。
 * 日本には夏時間が無いので、4 時間ずらした時刻の日付をそのまま使える。
 */
export const DAY_START_HOUR = 4

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** 4 時で区切った日付。YYYY-MM-DD。 */
export function dayOf(at: Date): string {
  return localDate(new Date(at.getTime() - DAY_START_HOUR * 60 * 60 * 1000))
}

/** YYYY-MM-DD の曜日。0 が日曜。 */
export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00`).getDay()
}

export function isDay(value: string): boolean {
  return DATE.test(value)
}

export function assertDay(value: string): string {
  if (!isDay(value)) throw new BadRequestError('日付が不正です')
  return value
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** プロンプトに渡すいまの時刻。「10月11日（日）14:12」。 */
export function nowLabel(at: Date): string {
  return `${at.getMonth() + 1}月${at.getDate()}日（${WEEKDAYS[at.getDay()]}）${localTime(at)}`
}

/**
 * 夜（22〜7 時）は裏方の仕事を始めず、通知も鳴らさない。止めていた間の分は朝いちばんにやる。
 * 目標を進める時の範囲（shared/types.ts の GOAL_HOUR_FROM〜GOAL_HOUR_TO）もこれに合わせてある。
 */
export const QUIET_FROM = 22
export const QUIET_UNTIL = 7

export function isQuiet(now: Date): boolean {
  const hour = now.getHours()
  return hour >= QUIET_FROM || hour < QUIET_UNTIL
}
