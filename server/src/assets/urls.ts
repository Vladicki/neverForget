export function assetUrl(assetId: string): string {
  return `/v1/assets/${encodeURIComponent(assetId)}`;
}
