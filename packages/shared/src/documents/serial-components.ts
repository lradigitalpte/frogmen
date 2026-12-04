/**
 * Splits one unit's kit serial typed on a single line, such as
 * "Motor : LFP1Z35 Remote: P11ZI01 Battery: LT02Z37", into its parts:
 * ["Motor: LFP1Z35", "Remote: P11ZI01", "Battery: LT02Z37"].
 * Plain serials (fewer than two "Label:" parts) come back unchanged.
 */
export function splitSerialComponents(serial: string): string[] {
  const text = serial.trim();
  if (!text) return [];

  const parts = text
    .split(/\s+(?=[A-Za-z][\w-]*\s*:)/)
    .map((part) => part.trim().replace(/^([^:]+?)\s*:\s*/, "$1: "))
    .filter(Boolean);

  const labelled = parts.filter((part) => /^[A-Za-z][^:]*:\s*\S/.test(part));
  return labelled.length >= 2 ? parts : [text];
}
