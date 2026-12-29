import type { Task, ActiveStage } from '../src/model'
export type Collision = { person: number; other: number; gap: number; uncertain: boolean }
export function studioMinute(zone: string, now?: number): string
export function activeStage(task: Task, minute: string): ActiveStage
export function collisions(tasks: Task[]): Map<number, Collision[]>
