export const formatDuration = (ms) => {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
};
export const formatBytes = (n) => {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
};
export const formatPercent = (ratio) => `${(ratio * 100).toFixed(1)}%`;
