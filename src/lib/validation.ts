export const DEFAULT_MIN_AGE = 10;
export const DEFAULT_MAX_AGE = 65;

/**
 * Strict Pakistani mobile number pattern:
 * - Must start with 03
 * - Must be exactly 11 digits total
 * - No spaces, dashes, +92 prefix, letters, or symbols allowed
 */
export const PAKISTANI_MOBILE_REGEX = /^03\d{9}$/;

export function isValidPakistaniMobile(value: string): boolean {
  return PAKISTANI_MOBILE_REGEX.test(value.trim());
}

export function getPakistaniPhoneError(
  label: string,
  value: string,
  required = true
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? `${label} is required. Enter an 11-digit Pakistani mobile number (e.g. 03001234567).`
      : null;
  }
  if (/[^0-9]/.test(trimmed)) {
    return `${label} must contain digits only in the format 03XXXXXXXXX (no letters, spaces, dashes, or +92).`;
  }
  if (!trimmed.startsWith('03')) {
    return `${label} must start with 03 (format: 03XXXXXXXXX).`;
  }
  if (trimmed.length !== 11) {
    return `${label} must be exactly 11 digits (currently ${trimmed.length} digit${trimmed.length === 1 ? '' : 's'}). Format: 03XXXXXXXXX.`;
  }
  return null;
}

export function normalizeAgeBounds(
  minAge?: number | null,
  maxAge?: number | null
): { minAge: number; maxAge: number } {
  const rawMin = typeof minAge === 'number' && Number.isFinite(minAge) ? Math.floor(minAge) : DEFAULT_MIN_AGE;
  const rawMax = typeof maxAge === 'number' && Number.isFinite(maxAge) ? Math.floor(maxAge) : DEFAULT_MAX_AGE;
  const safeMin = Math.max(1, Math.min(120, rawMin));
  const safeMax = Math.max(safeMin, Math.min(120, rawMax));
  return { minAge: safeMin, maxAge: safeMax };
}

function parseIsoDateStrict(dateStr: string): { year: number; month: number; day: number } | null {
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Timezone-safe calculation of current completed age in years from a YYYY-MM-DD DOB.
 * Returns null if the date is invalid or in the future.
 */
export function calculateAgeFromDob(dob: string, refDate: Date = new Date()): number | null {
  const parsed = parseIsoDateStrict(dob);
  if (!parsed) return null;

  const refYear = refDate.getFullYear();
  const refMonth = refDate.getMonth() + 1;
  const refDay = refDate.getDate();

  if (
    parsed.year > refYear ||
    (parsed.year === refYear && parsed.month > refMonth) ||
    (parsed.year === refYear && parsed.month === refMonth && parsed.day > refDay)
  ) {
    return null;
  }

  let age = refYear - parsed.year;
  if (refMonth < parsed.month || (refMonth === parsed.month && refDay < parsed.day)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

export function validateDobAndAge(
  dob: string,
  minAge?: number | null,
  maxAge?: number | null
): { age: number | null; error: string | null } {
  const bounds = normalizeAgeBounds(minAge, maxAge);
  const trimmed = dob.trim();
  if (!trimmed) {
    return { age: null, error: 'Date of Birth is required.' };
  }
  const parsed = parseIsoDateStrict(trimmed);
  if (!parsed) {
    return { age: null, error: 'Please enter a valid Date of Birth.' };
  }
  const now = new Date();
  const todayYear = now.getFullYear();
  const todayMonth = now.getMonth() + 1;
  const todayDay = now.getDate();
  if (
    parsed.year > todayYear ||
    (parsed.year === todayYear && parsed.month > todayMonth) ||
    (parsed.year === todayYear && parsed.month === todayMonth && parsed.day > todayDay)
  ) {
    return { age: null, error: 'Date of Birth cannot be a future date.' };
  }

  const age = calculateAgeFromDob(trimmed, now);
  if (age === null) {
    return { age: null, error: 'Unable to verify age from the selected Date of Birth.' };
  }
  if (age < bounds.minAge) {
    return {
      age,
      error: `Not eligible: applicants must be at least ${bounds.minAge} years old (calculated age: ${age}).`,
    };
  }
  if (age > bounds.maxAge) {
    return {
      age,
      error: `Not eligible: maximum eligible age is ${bounds.maxAge} years (calculated age: ${age}).`,
    };
  }
  return { age, error: null };
}

export function resolveDisplayAge(dob?: string, storedAge?: number): number | null {
  if (dob && dob.trim()) {
    const calculated = calculateAgeFromDob(dob);
    if (calculated !== null) return calculated;
  }
  if (typeof storedAge === 'number' && Number.isFinite(storedAge) && storedAge >= 0) {
    return Math.floor(storedAge);
  }
  return null;
}

export function formatDobDisplay(dob?: string): string {
  if (!dob) return '—';
  const parsed = parseIsoDateStrict(dob);
  if (!parsed) return dob;
  const dt = new Date(parsed.year, parsed.month - 1, parsed.day);
  return dt.toLocaleDateString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
