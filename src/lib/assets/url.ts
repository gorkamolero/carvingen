export function getAssetUrl(assetId: string, download = false) {
  return `/api/assets/${assetId}${download ? "?download=1" : ""}`;
}
