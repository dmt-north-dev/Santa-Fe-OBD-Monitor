import type { FloatingPillSizeMode } from '../types/dashboard';

export const FLOATING_PILL_SIZE_MODE_ORDER: readonly FloatingPillSizeMode[] = [
  'compact',
  'enlarged',
];

export const FLOATING_PILL_SIZE_MODE_LABELS: Record<FloatingPillSizeMode, string> = {
  compact: 'Обычный вид',
  enlarged: 'Увеличенный',
};

export function isValidFloatingPillSizeMode(value: unknown): value is FloatingPillSizeMode {
  return value === 'compact' || value === 'enlarged';
}
