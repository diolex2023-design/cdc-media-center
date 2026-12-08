export function formatClock12h(date: Date, includeSeconds = true): string {
  const rawHours = date.getHours();
  const period = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = rawHours % 12 || 12;
  const mins = String(date.getMinutes()).padStart(2, '0');
  if (!includeSeconds) {
    return `${hours12}:${mins} ${period}`;
  }
  const secs = String(date.getSeconds()).padStart(2, '0');
  return `${hours12}:${mins}:${secs} ${period}`;
}

export function formatTime12h(timeStr?: string | null): string {
  const raw = String(timeStr || '').trim();
  if (!raw) return '';
  if (/\b(?:am|pm)\b/i.test(raw)) {
    return raw.toUpperCase();
  }
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return raw;
  const h24 = Number(match[1]);
  const mins = Number(match[2]);
  if (!Number.isFinite(h24) || !Number.isFinite(mins) || h24 < 0 || h24 > 23 || mins < 0 || mins > 59) {
    return raw;
  }
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

export function formatDateTime12h(isoOrDate: string | number | Date): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate || '');
  const datePart = d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  return `${datePart} ${formatClock12h(d, false)}`;
}
