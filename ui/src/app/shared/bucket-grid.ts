export function bucketCount(from: string, to: string, bucketSeconds: number): number {
  const span = Date.parse(to) - Date.parse(from);
  return Math.max(1, Math.ceil(span / (bucketSeconds * 1000)));
}

export function bucketIndex(start: string, gridFrom: number, bucketMs: number): number {
  return Math.floor((Date.parse(start) - gridFrom) / bucketMs);
}
